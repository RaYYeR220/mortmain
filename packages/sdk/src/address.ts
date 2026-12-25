import { Asset, Keypair } from '@stellar/stellar-sdk';
import { buildBirth, newPlan } from './birth.js';
import type { Client, Receipt } from './client.js';
import { deriveChain, type Chain } from './derive.js';
import type { Plan } from './plan.js';
import { due, type Step } from './schedule.js';

export type OpeningStep = 'born' | 'armed' | 'recorded';

export interface OpenedAddress {
  /** False if a step failed; the last receipt says why. */
  ok: boolean;
  address: string;
  /** The key of the address. It has weight 0, so publishing it is safe. */
  deadKey: string;
  chain: Chain;
  receipts: { step: OpeningStep; receipt: Receipt }[];
}

/**
 * Opens a deposit address for the wallet `to`, runs its first renewal and keeps its
 * record in storage for the next 173 days. `funder` pays the reserve and the fees.
 */
export async function openAddress(
  client: Client,
  o: {
    to: string;
    assets: Asset[];
    funder: Keypair;
    schedule?: Partial<Pick<Plan, 'every' | 'life' | 'links'>>;
    exit?: Plan['exit'];
    /** Key of the new address. Leave it out: a random one is made and never leaves this call. */
    key?: Keypair;
    onStep?: (step: OpeningStep, receipt: Receipt) => void;
  },
): Promise<OpenedAddress> {
  const { net } = client;
  const { funder, onStep, key = Keypair.random(), ...wishes } = o;
  await client.requireContracts(o.assets);
  const address = key.publicKey();
  const plan = newPlan({ net, latestLedger: await client.latestLedger(), ...wishes });
  const chain = deriveChain({ ...net, address, plan });
  const source = await client.rpc.getAccount(funder.publicKey());
  const birth = buildBirth({ net, funder: source, address, assets: o.assets, plan, chain });
  birth.sign(funder, key);

  const opened: OpenedAddress = { ok: true, address, deadKey: key.secret(), chain, receipts: [] };
  const steps: [OpeningStep, () => Promise<Receipt>][] = [
    ['born', () => client.submit(birth)],
    ['armed', () => client.sponsor(chain.links[0]!.armTx, funder)],
    ['recorded', () => client.extendStorage(address, funder, 'record')],
  ];
  for (const [step, run] of steps) {
    const receipt = await run();
    opened.receipts.push({ step, receipt });
    onStep?.(step, receipt);
    if (!receipt.ok) return { ...opened, ok: false };
  }
  return opened;
}

/**
 * Recomputes the chain of an armed address from what the network has on record.
 * Refuses plans that list anything but Stellar assets: calling a stranger's contract
 * could waste the fees of whoever runs the renewals.
 */
export async function loadChain(client: Client, address: string): Promise<Chain | undefined> {
  const bound = await client.boundPlan(address);
  if (!bound) return undefined;
  const chain = deriveChain({ ...client.net, address, plan: bound.plan });
  if (!(await client.areStellarAssets(bound.plan.tokens))) {
    throw new Error(`${address} lists a token that is not a Stellar asset, so it is not safe to run.`);
  }
  return chain;
}

export interface Done<T> {
  step: T;
  receipt: Receipt;
}

/** Runs every renewal that is due, oldest first. Returns an empty list when none is. */
export async function renew(client: Client, chain: Chain, payer: Keypair): Promise<Done<Step>[]> {
  const [account, ledger] = await Promise.all([client.account(chain.input.address), client.latestLedger()]);
  const steps = account ? due(chain, account.sequence, ledger) : [];
  const done: Done<Step>[] = [];
  if (steps.length > 0) {
    const { address, plan } = chain.input;
    const awake = await client.wakeContracts(plan.tokens, payer, address);
    if (!awake.ok) throw new Error(`An archived contract could not be restored: ${awake.code}.`);
  }
  for (const step of steps) {
    // A renewal that fails on the network is used up, so one that cannot work today waits.
    const code = step.kind === 'arm' ? await client.rehearse(step.tx) : undefined;
    const receipt = code ? { ok: false, hash: '', code } : await client.sponsor(step.tx, payer);
    done.push({ step, receipt });
    if (!receipt.ok) break;
  }
  return done;
}

/** Delivers everything the address holds. Tokens with nothing to deliver are left out. */
export async function sweepAll(client: Client, chain: Chain, payer: Keypair): Promise<Done<string>[]> {
  const done: Done<string>[] = [];
  for (const token of chain.input.plan.tokens) {
    const receipt = await client.sweep(chain.input.address, token, payer);
    if (receipt.code !== 'nothing_to_sweep') done.push({ step: token, receipt });
  }
  return done;
}
