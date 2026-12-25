import { Asset, StrKey, Transaction, TransactionBuilder, scValToNative, xdr } from '@stellar/stellar-sdk';
import { birthOperations } from './birth.js';
import type { AccountView, Client } from './client.js';
import { deriveChain, toHex, type Chain } from './derive.js';
import type { Network } from './network.js';
import { PlanError, type Plan } from './plan.js';
import { allowanceKey, codeKey, instanceKey } from './resources.js';
import { expectedSigners, openLink } from './schedule.js';

export type Status = 'pass' | 'warn' | 'fail' | 'unknown';

export type CheckId =
  | 'key-dead'
  | 'forwarder-code'
  | 'plan-bound'
  | 'signers-derived'
  | 'no-sponsor'
  | 'reserve'
  | 'trustlines'
  | 'allowance-live'
  | 'storage-ttl'
  | 'born-clean'
  | 'recovery-exit';

export interface Check {
  id: CheckId;
  status: Status;
  title: string;
  detail: string;
}

export interface AuditReport {
  address: string;
  /** `sound`: every check passed. `broken`: do not send money here. */
  verdict: 'sound' | 'warning' | 'broken' | 'not-mortmain';
  summary: string;
  checks: Check[];
  ledger: number;
  plan?: Plan;
  /** Last ledger at which deliveries work without another renewal. */
  armedUntil?: number;
  /** Ledger at which the next renewal opens. Absent after the last one. */
  nextOpensAt?: number;
  linksLeft?: number;
}

export interface Trustline {
  /** Token contract id. */
  token: string;
  code: string;
  issuer: string;
  authorized: boolean;
  clawback: boolean;
}

/** Everything the verdict depends on, as read from the network. */
export interface ChainFacts {
  address: string;
  ledger: number;
  account?: AccountView;
  plan?: { plan: Plan; liveUntil: number };
  /** Wasm hash the forwarder contract runs, hex. */
  forwarderCode?: string;
  /** Last ledger the forwarder's instance and code are live. */
  forwarderLiveUntil?: number;
  /** Allowance of the forwarder per token contract id. */
  allowances: Record<string, { amount: bigint; until: number }>;
  trustlines?: Trustline[];
  /** The oldest transaction the network still has for this address. */
  firstTx?: { hash: string; ledger: number; envelope: string };
}

const LEDGERS_PER_DAY = 17_280;
const BASE_RESERVE = 5_000_000n;
const STORAGE_WARNING = 14 * LEDGERS_PER_DAY;

const days = (ledgers: number) => {
  const n = Math.floor(ledgers / LEDGERS_PER_DAY);
  return n < 1 ? `${ledgers} ledgers` : `${n} day${n === 1 ? '' : 's'}`;
};
const xlm = (stroops: bigint) => `${Number(stroops) / 1e7} XLM`;

/** Compares the address's first transaction with the birth its plan calls for. */
function bornClean(facts: ChainFacts, plan: Plan, chain: Chain, net: Network): Pick<Check, 'status' | 'detail'> {
  const { firstTx, address } = facts;
  if (!firstTx) return { status: 'unknown', detail: 'The history server did not return a first transaction.' };

  const parsed = TransactionBuilder.fromXDR(firstTx.envelope, net.passphrase);
  const tx = parsed instanceof Transaction ? parsed : parsed.innerTransaction;
  const creates = tx.operations.some((op) => op.type === 'createAccount' && op.destination === address);
  if (!creates) {
    return {
      status: 'unknown',
      detail: 'The history server no longer has the creation of this address, so its past cannot be checked.',
    };
  }

  const native = Asset.native().contractId(net.passphrase);
  const assets = plan.tokens.map((token) => {
    if (token === native) return Asset.native();
    const line = facts.trustlines?.find((t) => t.token === token);
    return line && new Asset(line.code, line.issuer);
  });
  const hex = (ops: readonly xdr.Operation[]) => ops.map((op) => op.toXdr('hex')).join();
  const actual = (tx.toEnvelope() as xdr.TransactionEnvelopeTx).v1.tx.operations;
  const born =
    assets.every((a) => a !== undefined) &&
    hex(actual) === hex(birthOperations(address, assets as Asset[], plan, chain));
  return born
    ? { status: 'pass', detail: `Created and closed in one transaction, ${firstTx.hash}. It has no earlier history.` }
    : {
        status: 'fail',
        detail:
          `The address was first created by ${firstTx.hash}, which is not its birth. ` +
          'Whoever held the key then may have left permissions behind.',
      };
}

/** Reaches a verdict from facts alone. Makes no network calls. */
export function judge(net: Network, facts: ChainFacts): AuditReport {
  const { address, ledger, account, plan: bound } = facts;
  const report = { address, ledger, checks: [] as Check[] };
  if (!account) {
    return { ...report, verdict: 'not-mortmain', summary: 'This account does not exist on the network.' };
  }
  if (!bound) {
    return {
      ...report,
      verdict: 'not-mortmain',
      summary: 'The forwarder has no plan for this account. It is an ordinary account, or it was never armed.',
    };
  }

  const { plan } = bound;
  const checks = report.checks;
  const check = (id: CheckId, title: string, status: Status, detail: string) =>
    checks.push({ id, title, status, detail });

  const dead = account.masterWeight === 0 && account.thresholds.every((t) => t === 1);
  check(
    'key-dead',
    'The key has no power',
    dead ? 'pass' : 'fail',
    dead
      ? 'Weight 0. Anything signed with it is refused.'
      : `Weight ${account.masterWeight}, thresholds ${account.thresholds.join('/')}. The key can still act.`,
  );

  const code = facts.forwarderCode === net.wasmHash;
  check(
    'forwarder-code',
    'The forwarder runs the published code',
    code ? 'pass' : 'fail',
    code ? `Code hash ${net.wasmHash}.` : `Expected ${net.wasmHash}, found ${facts.forwarderCode ?? 'nothing'}.`,
  );

  let chain: Chain | undefined;
  try {
    chain = deriveChain({ passphrase: net.passphrase, forwarder: net.forwarder, wasmHash: net.wasmHash, address, plan });
    check('plan-bound', 'Money can only go to one wallet', 'pass', `Bound to ${plan.to} for good.`);
  } catch (e) {
    if (!(e instanceof PlanError)) throw e;
    check('plan-bound', 'Money can only go to one wallet', 'fail', `The plan cannot work: ${e.message}`);
  }

  if (chain) {
    const expected = expectedSigners(chain, account.sequence);
    const actual = account.signers.map((s) => (s.type === 'preauth' && s.weight === 1 ? s.key : `${s.type} ${s.key}`)).sort();
    const same = expected.length > 0 && expected.join() === actual.join();
    const strangers = actual.filter((s) => !expected.includes(s));
    check(
      'signers-derived',
      'Only the renewal chain can act',
      same ? 'pass' : 'fail',
      same
        ? `All ${actual.length} signers were recomputed from the plan and match.`
        : strangers.length
          ? `Signers that are not part of the chain: ${strangers.join(', ')}.`
          : 'The signers are not the ones the plan leads to.',
    );
  }

  check(
    'no-sponsor',
    'Nobody else holds its reserve',
    account.sponsored === 0 ? 'pass' : 'fail',
    account.sponsored === 0
      ? 'The address pays its own reserve.'
      : `${account.sponsored} reserves are sponsored. The sponsor could withdraw them and stop the chain.`,
  );

  const lines = facts.trustlines;
  const slots = 2 + (lines?.length ?? 0) + 2 + (plan.exit ? 1 : 0);
  const needed = BigInt(slots) * BASE_RESERVE;
  const funded = account.xlm >= plan.floor && plan.floor >= needed;
  check(
    'reserve',
    'The reserve is safe from deliveries',
    funded ? 'pass' : 'fail',
    funded
      ? `${xlm(plan.floor)} always stay behind. The chain needs ${xlm(needed)}.`
      : `Holds ${xlm(account.xlm)}, keeps ${xlm(plan.floor)}, needs ${xlm(needed)}.`,
  );

  const native = Asset.native().contractId(net.passphrase);
  if (!lines) {
    check('trustlines', 'It can receive its tokens', 'unknown', 'The history server did not answer.');
  } else {
    const wanted = plan.tokens.filter((t) => t !== native);
    const missing = wanted.filter((t) => !lines.some((l) => l.token === t && l.authorized));
    const extra = lines.filter((l) => !wanted.includes(l.token)).map((l) => l.code);
    const clawback = lines.filter((l) => l.clawback).map((l) => l.code);
    const names = [...(plan.tokens.includes(native) ? ['XLM'] : []), ...lines.map((l) => l.code)].join(', ');
    if (missing.length || extra.length) {
      const parts = [
        missing.length && `cannot hold ${missing.join(', ')}`,
        extra.length && `also holds ${extra.join(', ')}, which would get stuck`,
      ];
      check('trustlines', 'It can receive its tokens', 'fail', `The address ${parts.filter(Boolean).join(' and ')}.`);
    } else if (clawback.length) {
      check('trustlines', 'It can receive its tokens', 'warn', `Accepts ${names}. The issuer of ${clawback.join(', ')} can take tokens back.`);
    } else {
      check('trustlines', 'It can receive its tokens', 'pass', `Accepts ${names}.`);
    }
  }

  const untils = plan.tokens.map((t) => {
    const a = facts.allowances[t];
    return a && a.amount > 0n && a.until >= ledger ? a.until : 0;
  });
  const armedUntil = Math.min(...untils);
  check(
    'allowance-live',
    'Deliveries work right now',
    armedUntil > 0 ? 'pass' : 'warn',
    armedUntil > 0
      ? `Good for another ${days(armedUntil - ledger)} without a renewal.`
      : 'The last renewal has run out. Money that arrives is safe and waits until anyone renews the address.',
  );

  const liveUntil = Math.min(bound.liveUntil, facts.forwarderLiveUntil ?? 0);
  const stored = liveUntil - ledger;
  check(
    'storage-ttl',
    'Its records are not about to be archived',
    stored > STORAGE_WARNING ? 'pass' : 'warn',
    stored > STORAGE_WARNING
      ? `Kept for another ${days(stored)}.`
      : `Kept for ${days(Math.max(0, stored))}. Anyone can extend this.`,
  );

  if (chain) {
    const { status, detail } = bornClean(facts, plan, chain, net);
    check('born-clean', 'Its key was never usable', status, detail);
  }

  check(
    'recovery-exit',
    'No way back in',
    plan.exit ? 'warn' : 'pass',
    plan.exit
      ? `The owner kept a recovery key, ${plan.exit.key}. It can take over after ${days(plan.exit.gap)} without a renewal.`
      : 'No recovery key was set up.',
  );

  const has = (s: Status) => checks.some((c) => c.status === s);
  const verdict = has('fail') ? 'broken' : has('warn') || has('unknown') ? 'warning' : 'sound';
  const summary = {
    broken: 'Do not send money here. At least one guarantee does not hold.',
    warning: 'The core guarantees hold, with the notes below.',
    sound: 'Every check passed.',
  }[verdict];

  const result: AuditReport = { ...report, verdict, summary, plan };
  if (armedUntil > 0) result.armedUntil = armedUntil;
  if (chain) {
    const open = openLink(chain, ledger);
    const next = chain.links[open + 1];
    if (next) result.nextOpensAt = next.opensAt;
    result.linksLeft = plan.links - open - 1;
  }
  return result;
}

interface HorizonAccount {
  balances: {
    asset_type: string;
    asset_code?: string;
    asset_issuer?: string;
    is_authorized?: boolean;
    is_clawback_enabled?: boolean;
  }[];
}

interface HorizonPage {
  _embedded: { records: { hash: string; ledger: number; envelope_xdr: string }[] };
}

/** Reads from the history server; `undefined` when it cannot answer, so checks report `unknown`. */
async function history<T>(net: Network, path: string): Promise<T | undefined> {
  try {
    const response = await fetch(`${net.horizonUrl}${path}`);
    return response.ok ? ((await response.json()) as T) : undefined;
  } catch {
    return undefined;
  }
}

export async function readFacts(client: Client, address: string): Promise<ChainFacts> {
  const { net, rpc } = client;
  const [account, plan, latest] = await Promise.all([
    client.account(address),
    client.boundPlan(address),
    client.latestLedger(),
  ]);
  const facts: ChainFacts = { address, ledger: latest, allowances: {} };
  if (account) facts.account = account;
  if (!account || !plan) return facts;
  facts.plan = plan;

  const tokens = plan.plan.tokens.filter((t) => StrKey.isValidContract(t));
  const [shared, allowances, details, first] = await Promise.all([
    rpc.getLedgerEntries(instanceKey(net.forwarder), codeKey(net.wasmHash)),
    rpc.getLedgerEntries(...tokens.map((t) => allowanceKey(t, address, net.forwarder))),
    history<HorizonAccount>(net, `/accounts/${address}`),
    history<HorizonPage>(net, `/accounts/${address}/transactions?order=asc&limit=1`),
  ]);

  if (shared.entries.length === 2) {
    facts.forwarderLiveUntil = Math.min(...shared.entries.map((e) => e.liveUntilLedgerSeq ?? 0));
  }
  for (const { val } of shared.entries) {
    if (val.type !== 'contractData') continue;
    const instance = (val as xdr.LedgerEntryDataContractData).contractData.val as xdr.ScValContractInstance;
    const { executable } = instance.instance;
    if (executable.type === 'contractExecutableWasm') facts.forwarderCode = toHex(executable.wasmHash.toXdr());
  }
  for (const token of tokens) {
    const key = allowanceKey(token, address, net.forwarder).toXdr('hex');
    const entry = allowances.entries.find((e) => e.key.toXdr('hex') === key);
    if (!entry) continue;
    const value = scValToNative((entry.val as xdr.LedgerEntryDataContractData).contractData.val) as {
      amount: bigint;
      live_until_ledger: number;
    };
    facts.allowances[token] = { amount: value.amount, until: value.live_until_ledger };
  }
  if (details) {
    facts.trustlines = details.balances
      .filter((b) => b.asset_code && b.asset_issuer)
      .map((b) => ({
        token: new Asset(b.asset_code!, b.asset_issuer!).contractId(net.passphrase),
        code: b.asset_code!,
        issuer: b.asset_issuer!,
        authorized: b.is_authorized === true,
        clawback: b.is_clawback_enabled === true,
      }));
  }
  const [oldest] = first?._embedded.records ?? [];
  if (oldest) facts.firstTx = { hash: oldest.hash, ledger: oldest.ledger, envelope: oldest.envelope_xdr };
  return facts;
}

/** Checks every guarantee of an address against the live network. */
export async function audit(client: Client, address: string): Promise<AuditReport> {
  return judge(client.net, await readFacts(client, address));
}
