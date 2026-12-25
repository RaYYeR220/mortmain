import { Asset, Keypair } from '@stellar/stellar-sdk';
import { buildBirth, newPlan } from './birth.js';
import type { Client, Receipt } from './client.js';
import { deriveChain, withSignature, type Chain } from './derive.js';
import { renewalReserve, type Plan } from './plan.js';
import { due, type Step } from './schedule.js';

export type OpeningStep = 'born' | 'armed';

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
 * Opens a deposit address for the wallet `to` and runs its first renewal. `funder`
 * pays the reserve and the fees. XLM is always accepted, listed or not.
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
  const native = Asset.native().contractId(net.passphrase);
  await wake(client, [...o.assets.map((a) => a.contractId(net.passphrase)), native], funder);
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

async function wake(client: Client, tokens: string[], payer: Keypair, address?: string): Promise<void> {
  const awake = await client.wakeContracts([...new Set(tokens)], payer, address ? { address } : {});
  if (!awake.ok) throw new Error(`An archived contract could not be restored: ${awake.code}.`);
}

/**
 * Runs every renewal that is due, oldest first. Returns an empty list when none is.
 *
 * A renewal that fails on the network is used up. So if this one could not work today,
 * nothing is submitted, and the only entry in the list says why.
 */
export async function renew(client: Client, chain: Chain, payer: Keypair): Promise<Done<Step>[]> {
  const { address, passphrase, plan } = chain.input;
  const [account, { ledger, baseReserve }] = await Promise.all([client.account(address), client.latest()]);
  const steps = account ? due(chain, account.sequence, ledger) : [];
  const last = steps.at(-1);
  if (!account || !last) return [];

  await wake(client, plan.tokens, payer, address);
  const poor = account.xlm < renewalReserve(plan, passphrase, baseReserve);
  const problem = poor ? 'low_reserve' : last.kind === 'arm' ? await client.rehearse(last.tx) : undefined;
  if (problem) return [{ step: last, receipt: { ok: false, hash: '', code: problem } }];

  const done: Done<Step>[] = [];
  for (const step of steps) {
    const receipt = await client.sponsor(step.tx, payer);
    done.push({ step, receipt });
    if (!receipt.ok) break;
  }
  return done;
}

/** XLM the address lacks for its next renewal, in stroops. 0 unless the network raised its base reserve a lot. */
export async function missingReserve(client: Client, chain: Chain): Promise<bigint> {
  const { address, passphrase, plan } = chain.input;
  const [account, { baseReserve }] = await Promise.all([client.account(address), client.latest()]);
  const missing = renewalReserve(plan, passphrase, baseReserve) - (account?.xlm ?? 0n);
  return missing > 0n ? missing : 0n;
}

/** Delivers everything the address holds. Tokens with nothing to deliver are left out. */
export async function sweepAll(client: Client, chain: Chain, payer: Keypair): Promise<Done<string>[]> {
  const { address, passphrase, plan } = chain.input;
  const native = Asset.native().contractId(passphrase);
  const [account, { baseReserve }] = await Promise.all([client.account(address), client.latest()]);
  // The forwarder wants to see a third more than the reserve of today, which is what the
  // next renewal takes. The floor of the plan covers that until the base reserve doubles.
  const reserve = BigInt(2 + (account?.subentries ?? 0)) * baseReserve;
  const enough = (reserve * 4n + 2n) / 3n;

  const done: Done<string>[] = [];
  for (const token of plan.tokens) {
    const receipt = await client.sweep(address, token, payer, token === native ? enough : 0n);
    if (receipt.code !== 'nothing_to_sweep') done.push({ step: token, receipt });
  }
  return done;
}

/**
 * Gives control of an address to its recovery key, if it was opened with one. The
 * network refuses this until the address has been idle for the time in its plan. It
 * ends the renewal chain for good.
 */
export async function recover(client: Client, chain: Chain, exitKey: Keypair, payer: Keypair): Promise<Receipt> {
  if (!chain.exitTx) throw new Error(`${chain.input.address} has no recovery key.`);
  return client.sponsor(withSignature(chain.exitTx, exitKey), payer);
}
