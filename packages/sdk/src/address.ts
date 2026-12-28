import { Asset, Keypair } from '@stellar/stellar-sdk';
import { buildBirth, newPlan } from './birth.js';
import type { Client, Receipt } from './client.js';
import { deriveChain, withSignature, type Chain } from './derive.js';
import type { Network } from './network.js';
import { renewalReserve, reserveToLeave, type Plan } from './plan.js';
import { armFee } from './resources.js';
import { due, type Step } from './schedule.js';
import { toDecimal } from './units.js';

export type OpeningStep = 'born' | 'armed';

export interface OpenedAddress {
  /** False if a step failed; the last receipt says why. If it was born, `renew` can still finish the job. */
  ok: boolean;
  address: string;
  /** The key of the address. Once it is born the key has weight 0 on this network, and nobody needs it: forget it, unless you want to show that it does nothing. */
  deadKey: string;
  chain: Chain;
  receipts: { step: OpeningStep; receipt: Receipt }[];
}

/**
 * What the payer of a new address needs, in stroops: the reserve that stays on it, and
 * the fee its first renewal has to offer. All but about 0.2 XLM of that fee comes back.
 */
export const openingCost = (plan: Plan): bigint => plan.floor + BigInt(armFee(plan.tokens.length)) + 2_000_000n;

async function requireFunds(client: Client, payer: string, plan: Plan, baseReserve: bigint): Promise<void> {
  const account = await client.account(payer);
  if (!account) throw new Error(`The payer ${payer} does not exist on ${client.net.name}.`);
  const { xlm, subentries, sponsoring, sponsored, sellingLiabilities } = account;
  const free = xlm - BigInt(2 + subentries + sponsoring - sponsored) * baseReserve - sellingLiabilities;
  if (free >= openingCost(plan)) return;
  throw new Error(
    `The payer can spend ${toDecimal(free > 0n ? free : 0n)} XLM and needs ${toDecimal(openingCost(plan))}: ` +
      `${toDecimal(plan.floor)} stay on the address, and the first renewal has to offer the rest as a fee. Most of it comes back.`,
  );
}

/**
 * Opens a deposit address for the wallet `to` and runs its first renewal. `funder`
 * pays the reserve and the fees. XLM is always accepted, listed or not.
 *
 * Throws if anything is wrong before money is spent. After that it returns, and `ok`
 * says whether the address may be used.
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
    /** Called before anything is paid for. Save `chainToJson(chain)` to finish an opening that was interrupted. */
    onPlanned?: (chain: Chain) => void;
    onStep?: (step: OpeningStep, receipt: Receipt) => void;
  },
): Promise<OpenedAddress> {
  const { net } = client;
  const { funder, onPlanned, onStep, key = Keypair.random(), ...wishes } = o;
  await client.requireContracts(o.assets);
  const { ledger, baseReserve } = await client.latest();
  const plan = newPlan({ net, latestLedger: ledger, baseReserve, ...wishes });
  await requireFunds(client, funder.publicKey(), plan, baseReserve);
  const awake = await client.wakeContracts(plan.tokens, funder);
  if (!awake.ok) throw new Error(`The contracts behind an address could not be kept in storage: ${awake.code}.`);
  const address = key.publicKey();
  const chain = deriveChain({ ...net, address, plan });
  onPlanned?.(chain);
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

/** Everything needed to finish an opening that was interrupted. Contains no secrets. */
export function chainToJson({ input }: Chain, net: Network): string {
  const { address, plan } = input;
  const saved = { network: net.name, address, plan: { ...plan, base: String(plan.base), floor: String(plan.floor) } };
  return JSON.stringify(saved, null, 2);
}

export function chainFromJson(net: Network, json: string): Chain {
  const { network, address, plan } = JSON.parse(json);
  if (network !== net.name) throw new Error(`This address is on ${network}, not on ${net.name}.`);
  return deriveChain({ ...net, address, plan: { ...plan, base: BigInt(plan.base), floor: BigInt(plan.floor) } });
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

const LOW_RESERVE: Receipt = { ok: false, hash: '', code: 'low_reserve' };

/**
 * Runs every renewal that is due, oldest first. Returns an empty list when none is.
 *
 * A renewal that fails on the network is used up. So if this one could not work today,
 * nothing is submitted, and the only entry in the list says why. Also finishes an
 * opening whose first renewal did not go through.
 */
export async function renew(client: Client, chain: Chain, payer: Keypair): Promise<Done<Step>[]> {
  const { address, passphrase, plan } = chain.input;
  const [account, { ledger, baseReserve }] = await Promise.all([client.account(address), client.latest()]);
  const steps = account ? due(chain, account.sequence, ledger) : [];
  const last = steps.at(-1);
  if (!account || !last) return [];

  if (account.xlm < renewalReserve(plan, passphrase, baseReserve)) return [{ step: last, receipt: LOW_RESERVE }];
  const awake = await client.wakeContracts(plan.tokens, payer, { address });
  if (!awake.ok) return [{ step: last, receipt: awake }];
  const problem = last.kind === 'arm' ? await client.rehearse(last.tx) : undefined;
  if (problem) return [{ step: last, receipt: { ok: false, hash: '', code: problem } }];

  const done: Done<Step>[] = [];
  for (const step of steps) {
    const receipt = await client.sponsor(step.tx, payer);
    done.push({ step, receipt });
    if (!receipt.ok) break;
  }
  return done;
}

/**
 * XLM the address lacks for its next renewal, in stroops. 0 unless the network raised its
 * base reserve a lot. It has to arrive before that renewal opens: after that, any stranger
 * can submit it, and with too little XLM it fails and ends the chain.
 */
export async function missingReserve(client: Client, chain: Chain): Promise<bigint> {
  const { address, passphrase, plan } = chain.input;
  const [account, { baseReserve }] = await Promise.all([client.account(address), client.latest()]);
  const missing = renewalReserve(plan, passphrase, baseReserve) - (account?.xlm ?? 0n);
  return missing > 0n ? missing : 0n;
}

/**
 * Delivers everything the address holds. Tokens with nothing to deliver are left out,
 * and so is anything below `atLeast` stroops: a delivery costs its payer 0.01 XLM, and
 * sending a speck of dust costs nothing.
 *
 * `storage_expired` means that the forwarder was archived and has to be brought back
 * with `client.extendStorage` first. On mainnet that costs about 20 XLM.
 */
export async function sweepAll(
  client: Client,
  chain: Chain,
  payer: Keypair,
  { atLeast = 1n }: { atLeast?: bigint } = {},
): Promise<Done<string>[]> {
  const { address, passphrase, plan } = chain.input;
  const native = Asset.native().contractId(passphrase);
  const [account, { baseReserve }] = await Promise.all([client.account(address), client.latest()]);

  const done: Done<string>[] = [];
  for (const token of plan.tokens) {
    const leave = token === native ? reserveToLeave(plan, account?.subentries ?? 0, baseReserve) : 0n;
    const found = atLeast > 1n ? await client.sweep(address, token, payer, { leave, dryRun: true }) : undefined;
    if (found?.ok && (found.returnValue as bigint) < atLeast) continue;
    const receipt = await client.sweep(address, token, payer, { leave });
    if (receipt.code !== 'nothing_to_sweep') done.push({ step: token, receipt });
  }
  return done;
}

/** Ledger from which the recovery key works if nobody renews the address before. Absent without such a key. */
export async function recoveryOpensAt(client: Client, chain: Chain): Promise<number | undefined> {
  const { address, plan } = chain.input;
  const lastActive = plan.exit && (await client.account(address))?.lastActive;
  return lastActive === undefined ? undefined : lastActive + plan.exit!.gap;
}

/**
 * Gives control of an address to its recovery key, if it was opened with one. The
 * network refuses this until the address has been idle for the time in its plan. It
 * ends the renewal chain for good.
 *
 * With too little XLM on the address the network would use the attempt up, and nothing
 * could ever leave again. So nothing is submitted then, and the code is `low_reserve`.
 */
export async function recover(client: Client, chain: Chain, exitKey: Keypair, payer: Keypair): Promise<Receipt> {
  const { address, plan } = chain.input;
  if (!chain.exitTx || !plan.exit) throw new Error(`${address} has no recovery key.`);
  if (exitKey.publicKey() !== plan.exit.key) throw new Error(`The recovery key of ${address} is ${plan.exit.key}, not ${exitKey.publicKey()}.`);
  if ((await missingReserve(client, chain)) > 0n) return LOW_RESERVE;
  return client.sponsor(withSignature(chain.exitTx, exitKey), payer);
}
