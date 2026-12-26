import { Account, Asset, Keypair, Memo, Operation, StrKey, Transaction, extractBaseAddress, xdr } from '@stellar/stellar-sdk';
import { birthTransaction, keylessOperations } from './birth.js';
import type { Client, Receipt } from './client.js';
import { addressTx, buildArmTx, hashOf, withFee } from './derive.js';
import { bornClean, horizon, readHistory, type Finding } from './history.js';
import { assetToString, parseAsset, type Network } from './network.js';
import { BASE_RESERVE, LIFE, reserveToLeave, validateWallet, type Plan } from './plan.js';
import { MONTH, toDecimal } from './units.js';

/**
 * A courier carries one payment from a contract wallet to an exchange. Exchanges
 * ignore payments made by contracts; a courier is a classic account, so its payment
 * is an ordinary one, with a memo. It is born without a usable key, can only pay
 * that exchange or return the money, and deletes itself afterwards.
 */

/** Ledgers its birth has to get in. Deliveries open right after, about 35 seconds later. */
export const COURIER_WINDOW = 6;
/** Default wait before undelivered money can go back: about an hour. */
export const REFUND_AFTER = 720;
/** Default wait between the refund and closing the account: about 4 hours. */
export const CLOSE_AFTER = 2_880;
/** Longest wait a courier may impose before money can go back: 30 days. */
const MAX_REFUND_AFTER = MONTH;
/** How long after the refund opens its contracts have to stay in storage: a week. */
const REFUND_MARGIN = 120_960;
const MAX_MEMO_BYTES = 28;

export interface CourierMemo {
  type: 'text' | 'id';
  value: string;
}

export interface CourierInput {
  net: Network;
  /** Pays the reserve and gets it back. Never has access to the money. */
  funder: string;
  /** The courier's own address. */
  address: string;
  /** The wallet that sends, and that gets the money back if it cannot be delivered. */
  wallet: string;
  exchange: string;
  memo?: CourierMemo;
  asset: Asset;
  /** Stroops. */
  amount: bigint;
  /** Ledger to count from, normally the next one. */
  start: number;
  refundAfter?: number;
  closeAfter?: number;
  /** What the network asked accounts to hold per entry when the courier was opened, in stroops. */
  baseReserve?: bigint;
  /** From `randomSalt()`. Keeps the transactions secret until they are used. */
  salt: bigint;
}

export interface Courier {
  input: CourierInput;
  assets: Asset[];
  birth: ReturnType<typeof keylessOperations>;
  /** Pays the exchange, closes the trustline and deletes the account, all or nothing. */
  deliver: Transaction;
  /** Only pays. For when somebody blocks the closing by sending the courier a speck of the token. */
  payOnly: Transaction;
  /** Lets the forwarder return whatever is left to the wallet. */
  refund: Transaction;
  /**
   * Deletes the account. Impossible before `refund` has run, because an early attempt
   * would use up the sequence number that `refund` needs and lock the money in.
   * Absent for XLM, where it could take the money along.
   */
  close?: Transaction;
  /** Ledger at which `deliver` opens. */
  opensAt: number;
  refundOpensAt: number;
  closeOpensAt: number;
  /** The one-link plan behind `refund`. */
  plan: Plan;
}

export type CourierErrorCode =
  | 'exchange_is_contract'
  | 'exchange_malformed'
  | 'memo_too_long'
  | 'memo_not_a_number'
  | 'memo_with_muxed'
  | 'amount_not_positive'
  | 'schedule_invalid';

export class CourierError extends Error {
  constructor(
    readonly code: CourierErrorCode,
    message: string,
  ) {
    super(message);
    this.name = 'CourierError';
  }
}

/** 53 random bits. Guessing them would only force a refund, never move the money elsewhere. */
export function randomSalt(): bigint {
  const [high, low] = crypto.getRandomValues(new Uint32Array(2));
  return (BigInt(high! >>> 11) << 32n) | BigInt(low!);
}

function toMemo(memo: CourierMemo | undefined): Memo {
  if (!memo) return Memo.none();
  if (memo.type === 'id') {
    if (!/^\d+$/.test(memo.value) || BigInt(memo.value) >= 1n << 64n) {
      throw new CourierError('memo_not_a_number', `"${memo.value}" is not a numeric memo.`);
    }
    return Memo.id(memo.value);
  }
  if (new TextEncoder().encode(memo.value).length > MAX_MEMO_BYTES) {
    throw new CourierError('memo_too_long', `A text memo holds ${MAX_MEMO_BYTES} bytes, this one is longer.`);
  }
  return Memo.text(memo.value);
}

function validateCourier(input: CourierInput): void {
  const { exchange, memo, amount, net, wallet } = input;
  validateWallet(wallet, net.forwarder);
  if (StrKey.isValidContract(exchange)) {
    throw new CourierError('exchange_is_contract', `${exchange} is a contract wallet. Pay it directly.`);
  }
  const muxed = StrKey.isValidMed25519PublicKey(exchange);
  if (!muxed && !StrKey.isValidEd25519PublicKey(exchange)) {
    throw new CourierError('exchange_malformed', `"${exchange}" is not a valid Stellar address. Check it for a typo.`);
  }
  if (muxed && memo) {
    throw new CourierError('memo_with_muxed', 'An M-address already contains the memo. Leave the memo empty.');
  }
  if (amount <= 0n) throw new CourierError('amount_not_positive', 'The amount has to be more than zero.');
  const { start, refundAfter = REFUND_AFTER, closeAfter = CLOSE_AFTER } = input;
  const whole = [start, refundAfter, closeAfter].every((n) => Number.isSafeInteger(n) && n > 0);
  if (!whole || refundAfter <= COURIER_WINDOW + 1 || refundAfter > MAX_REFUND_AFTER) {
    throw new CourierError(
      'schedule_invalid',
      `The refund has to open between ${COURIER_WINDOW + 2} and ${MAX_REFUND_AFTER} ledgers after the start.`,
    );
  }
}

/** Works out everything a courier can ever do. The same input always gives the same courier. */
export function deriveCourier(input: CourierInput): Courier {
  validateCourier(input);
  const { net, address, funder, exchange, asset, start, salt } = input;
  const passphrase = net.passphrase;
  const assets = asset.isNative() ? [] : [asset];
  // An account can only be deleted once its sequence number lies in the past.
  const base = BigInt(start + COURIER_WINDOW) << 32n;
  const opensAt = start + COURIER_WINDOW + 1;
  const refundOpensAt = start + (input.refundAfter ?? REFUND_AFTER);
  const closeOpensAt = refundOpensAt + (input.closeAfter ?? CLOSE_AFTER);

  // Any value up to the account's own sequence is valid here, so this is where the salt hides.
  const minSequence = salt % base;

  const pay = Operation.payment({ destination: exchange, asset, amount: toDecimal(input.amount) });
  const dropTrust = assets.map((a) => Operation.changeTrust({ asset: a, limit: '0' }));
  const merge = Operation.accountMerge({ destination: funder });

  const classic = (n: bigint, opens: number, operations: xdr.Operation[], memo: Memo, atLeast = minSequence) => {
    const tx = addressTx({ address, passphrase, sequence: base + n, opensAt: opens, minSequence: atLeast });
    for (const op of operations) tx.addOperation(op);
    return withFee(tx.addMemo(memo).build(), 0, passphrase);
  };

  const memo = toMemo(input.memo);
  const signerCount = asset.isNative() ? 3n : 4n;
  const plan: Plan = {
    to: input.wallet,
    tokens: [asset.contractId(passphrase)],
    start: refundOpensAt,
    every: 0,
    life: LIFE,
    links: 1,
    base,
    floor: (2n + BigInt(assets.length) + signerCount) * (input.baseReserve ?? BASE_RESERVE),
  };
  const deliver = classic(1n, opensAt, [pay, ...dropTrust, merge], memo);
  const payOnly = classic(2n, opensAt, [pay], memo);
  const refund = buildArmTx(
    { passphrase, forwarder: net.forwarder, wasmHash: net.wasmHash, address, plan },
    { sequence: base + 3n, opensAt: refundOpensAt, until: refundOpensAt + LIFE, minSequence },
  );
  const courier = { input, assets, deliver, payOnly, refund, opensAt, refundOpensAt, closeOpensAt, plan };
  const close = asset.isNative() ? undefined : classic(4n, closeOpensAt, [...dropTrust, merge], Memo.id(String(salt)), base + 3n);
  const signers = [deliver, payOnly, refund, ...(close ? [close] : [])];
  const birth = keylessOperations({ address, balance: plan.floor, assets, base, signers });
  return close ? { ...courier, close, birth } : { ...courier, birth };
}

/** Opens the courier. Sign with the funder and the courier's key, then throw that key away. */
export function buildCourierBirth(courier: Courier, funder: Account): Transaction {
  const { net, start } = courier.input;
  return birthTransaction({ net, funder, operations: courier.birth, lastLedger: start + COURIER_WINDOW });
}

/** Opens a courier for real. Its key exists only inside this function. */
export async function openCourier(
  client: Client,
  o: Omit<CourierInput, 'net' | 'funder' | 'address' | 'start' | 'salt' | 'baseReserve'> & { funder: Keypair },
): Promise<{ courier: Courier; receipt: Receipt }> {
  const { funder, ...rest } = o;
  await client.requireContracts([o.asset]);
  // There is only one refund, so nothing it reads may be archived when it opens.
  const lasting = (o.refundAfter ?? REFUND_AFTER) + 2 * REFUND_MARGIN;
  const awake = await client.wakeContracts([o.asset.contractId(client.net.passphrase)], funder, { lasting });
  if (!awake.ok) throw new Error(`The contracts behind a refund could not be kept in storage: ${awake.code}.`);
  const key = Keypair.random();
  const { ledger, baseReserve } = await client.latest();
  const courier = deriveCourier({
    ...rest,
    net: client.net,
    funder: funder.publicKey(),
    address: key.publicKey(),
    start: ledger + 1,
    baseReserve,
    salt: randomSalt(),
  });
  const birth = buildCourierBirth(courier, await client.rpc.getAccount(funder.publicKey()));
  birth.sign(funder, key);
  return { courier, receipt: await client.submit(birth) };
}

/** Everything needed to finish or refund a courier later. Keep it private until it is delivered. */
export function courierToJson({ input }: Courier): string {
  const { net, asset, ...rest } = input;
  const saved = { ...rest, network: net.name, asset: assetToString(asset) };
  return JSON.stringify(saved, (_, value: unknown) => (typeof value === 'bigint' ? String(value) : value), 2);
}

export function courierFromJson(net: Network, json: string): Courier {
  const { network, asset, amount, salt, baseReserve = BASE_RESERVE, ...rest } = JSON.parse(json);
  if (network !== net.name) throw new Error(`This courier is on ${network}, not on ${net.name}.`);
  const numbers = { amount: BigInt(amount), salt: BigInt(salt), baseReserve: BigInt(baseReserve) };
  return deriveCourier({ ...rest, ...numbers, net, asset: parseAsset(net, asset) });
}

/**
 * Problems the network can see before an exchange is paid. An empty list does not mean
 * that no memo is needed: most exchanges that need one do not say so on the network.
 */
export async function checkDestination(
  client: Client,
  o: Pick<CourierInput, 'exchange' | 'asset' | 'amount' | 'memo'>,
): Promise<string[]> {
  const address = o.exchange.startsWith('M') ? extractBaseAddress(o.exchange) : o.exchange;
  const accountId = Keypair.fromPublicKey(address).xdrAccountId();
  // SEP-29: accounts that lose payments without a memo say so in this entry.
  const memoRequired = xdr.LedgerKey.data(new xdr.LedgerKeyData({ accountId, dataName: 'config.memo_required' }));
  const { asset } = o;
  const needsLine = !asset.isNative() && asset.issuer !== address;
  const [account, flagged, line] = await Promise.all([
    client.account(address),
    client.rpc.getLedgerEntries(memoRequired).then(({ entries }) => entries.length > 0),
    needsLine ? client.trustline(address, asset) : undefined,
  ]);

  if (!account) return ['That address does not exist on the network.'];
  const problems: string[] = [];
  if (flagged && !o.memo && !o.exchange.startsWith('M')) {
    problems.push('That address requires a memo. Without it the payment would be lost.');
  }
  if (needsLine) {
    if (!line) problems.push(`That address does not accept ${asset.code}.`);
    else if (!line.authorized) problems.push(`That address is not allowed to hold ${asset.code}.`);
    else if (line.limit - line.balance < o.amount) problems.push(`That address cannot take that much ${asset.code}.`);
  }
  return problems;
}

/** What the wallet checks before it pays a courier that somebody else opened. */
export async function checkCourier(client: Client, courier: Courier): Promise<Finding> {
  const { address, net } = courier.input;
  const { tokens } = courier.plan;
  const [account, ledger, refundable, storedUntil, problem, history] = await Promise.all([
    client.account(address),
    client.latestLedger(),
    client.areStellarAssets(tokens),
    client.contractsLiveUntil(tokens),
    client.rehearse(courier.refund),
    readHistory(net, address),
  ]);
  if (!account) return { status: 'fail', detail: 'The courier does not exist.' };
  if (!refundable) return { status: 'fail', detail: 'The token has no contract yet, so a refund could not work.' };
  // An address that was armed before, deleted and born again is still bound to its first plan.
  if (problem) return { status: 'fail', detail: `A refund would fail and lock the money in: ${problem}.` };
  if (storedUntil < courier.refundOpensAt + REFUND_MARGIN) {
    return { status: 'fail', detail: 'A contract could be archived before the refund opens. Extend its storage first.' };
  }
  if (courier.opensAt > ledger + 2 * COURIER_WINDOW + 1 || courier.refundOpensAt > ledger + MAX_REFUND_AFTER) {
    return { status: 'fail', detail: 'The courier starts too far in the future and would hold the money until then.' };
  }

  const known = [courier.deliver, courier.payOnly, courier.refund, ...(courier.close ? [courier.close] : [])];
  const expected = known.map(hashOf).sort().join();
  const actual = account.signers.map((s) => (s.type === 'preauth' && s.weight === 1 ? s.key : s.type)).sort().join();
  if (account.masterWeight !== 0 || account.thresholds.some((t) => t !== 1) || expected !== actual) {
    return { status: 'fail', detail: 'Somebody other than its own four transactions can act for the courier.' };
  }
  if (account.sequence !== courier.plan.base) return { status: 'fail', detail: 'The courier was already used.' };
  if (account.subentries !== known.length + courier.assets.length || account.sponsored || account.sponsoring) {
    return { status: 'fail', detail: 'Something else is attached to the courier.' };
  }
  return bornClean({
    history,
    ledger,
    address,
    passphrase: net.passphrase,
    birth: courier.birth,
    known: new Set(known.map(hashOf)),
  });
}

/**
 * Pays the exchange. If a speck of dust blocks the closing step, or somebody sent far
 * more XLM than the order says, it sends the plain payment instead; the rest stays on
 * the courier and goes back to the wallet with `refund`.
 *
 * An XLM courier that is not closed here loses its reserve for good. So a smaller
 * excess goes to the funder with the reserve, or anybody could burn it with dust.
 */
export async function deliver(client: Client, courier: Courier, payer: Keypair): Promise<Receipt> {
  const { address, asset, amount } = courier.input;
  const { floor } = courier.plan;
  if (asset.isNative() && (await client.balance(address, asset)) - amount - floor > floor) {
    return client.sponsor(courier.payOnly, payer);
  }
  const first = await client.sponsor(courier.deliver, payer);
  const blocked = first.ledger !== undefined && !first.ok && !first.code?.startsWith('payment');
  return blocked ? client.sponsor(courier.payOnly, payer) : first;
}

/**
 * Returns what is left on the courier to the wallet. Works from `refundOpensAt` on,
 * for about 173 days: the permission it needs cannot be signed for longer.
 */
export async function refund(client: Client, courier: Courier, payer: Keypair): Promise<Receipt> {
  const { address, asset } = courier.input;
  const { base, tokens } = courier.plan;
  // Read before the plan: a refund that somebody else runs in between must not look like a failed one.
  const before = await client.account(address);
  if (!(await client.boundPlan(address))) {
    if (before && before.sequence >= base + 3n) return { ok: false, hash: '', code: 'refund_used_up' };
    // There is only one refund, so it must not fail on an archived contract.
    const awake = await client.wakeContracts(tokens, payer);
    if (!awake.ok) return awake;
    const problem = await client.rehearse(courier.refund);
    if (problem) return { ok: false, hash: '', code: problem };
    const receipt = await client.sponsor(courier.refund, payer);
    if (!receipt.ok) return receipt;
  }
  const [account, { baseReserve }] = await Promise.all([client.account(address), client.latest()]);
  // XLM the network does not let go of has to stay, or the whole transfer fails.
  const leave = asset.isNative() ? reserveToLeave(courier.plan, account?.subentries ?? 0, baseReserve) : 0n;
  return client.sweep(address, tokens[0]!, payer, { leave });
}

/**
 * How a courier's payment ended, according to the network's history. `unknown` while
 * it has not ended, or when the history server does not answer.
 */
export async function courierOutcome(client: Client, courier: Courier): Promise<'delivered' | 'returned' | 'unknown'> {
  const worked = async (tx: Transaction) =>
    (await horizon<{ successful: boolean }>(client.net, `/transactions/${hashOf(tx)}`))?.successful === true;
  const [delivered, paid, refunded] = await Promise.all([courier.deliver, courier.payOnly, courier.refund].map(worked));
  return delivered || paid ? 'delivered' : refunded ? 'returned' : 'unknown';
}

export type CourierState =
  | 'waiting for the money'
  | 'waiting to leave'
  | 'delivered'
  | 'not delivered'
  | 'waiting to refund'
  | 'refunded'
  | 'waiting to close'
  | 'closed'
  | 'gone'
  | 'stuck';

/**
 * Takes the next step of a courier, if there is one to take. Call it again and again
 * until it says `delivered` or `refunded`. If the account is still there after that,
 * calling it later frees the reserve and says `closed`. An XLM courier that was
 * refunded stays, empty, with its reserve.
 *
 * A receipt that is not ok comes with the state that is still to be left. Without a
 * ledger, nothing was used up and the next call tries again.
 *
 * `waiting to close`, `closed` and `gone` do not say who got the money, because any
 * stranger may have taken the steps before. `courierOutcome` does. `stuck` means that
 * the refund can no longer work.
 */
export async function advance(
  client: Client,
  courier: Courier,
  payer: Keypair,
): Promise<{ state: CourierState; receipt?: Receipt }> {
  const { address, asset, amount } = courier.input;
  const { base, floor } = courier.plan;
  const [account, balance, ledger] = await Promise.all([
    client.account(address),
    client.balance(address, asset),
    client.latestLedger(),
  ]);
  if (!account) return { state: 'gone' };

  const left = asset.isNative() ? balance - floor : balance;
  if (account.sequence === base && ledger < courier.refundOpensAt) {
    if (left < amount) return { state: 'waiting for the money' };
    if (ledger < courier.opensAt) return { state: 'waiting to leave' };
    const receipt = await deliver(client, courier, payer);
    return { state: receipt.ok ? 'delivered' : receipt.ledger ? 'not delivered' : 'waiting to leave', receipt };
  }
  if (left > 0n || account.sequence < base + 3n) {
    if (ledger < courier.refundOpensAt) return { state: 'waiting to refund' };
    const receipt = await refund(client, courier, payer);
    if (receipt.ok) return { state: 'refunded', receipt };
    if (receipt.code === 'nothing_to_sweep') return { state: 'refunded' };
    const over = receipt.code === 'refund_used_up' || ledger > courier.refundOpensAt + courier.plan.life;
    return { state: over ? 'stuck' : 'waiting to refund', receipt };
  }
  if (!courier.close) return { state: 'refunded' };
  if (ledger < courier.closeOpensAt) return { state: 'waiting to close' };
  const receipt = await client.sponsor(courier.close, payer);
  return { state: receipt.ok ? 'closed' : 'waiting to close', receipt };
}
