import {
  FeeBumpTransaction,
  TransactionBuilder,
  extractBaseAddress,
  type Transaction,
  type xdr,
} from '@stellar/stellar-sdk';
import { hashOf } from './derive.js';
import type { Network } from './network.js';

/** The longest an allowance can live on Stellar: the maximum entry lifetime, in ledgers. */
const LONGEST_PERMISSION = 3_110_400;
/** Servers that go back this far have everything: the first ledgers of a network hold no user accounts. */
const FIRST_LEDGERS = 128;

/** The past of an address, oldest first, up to the transaction that created it. */
export interface History {
  transactions: { hash: string; ledger: number; envelope: string }[];
  /** False when the server had more transactions than were read. */
  complete: boolean;
  /** Oldest ledger the server still has. */
  elderLedger: number;
}

export interface Finding {
  status: 'pass' | 'fail' | 'unknown';
  detail: string;
}

/** Muxed addresses are the same account, so they must not hide who acted. */
const base = (address: string) => (address.startsWith('M') ? extractBaseAddress(address) : address);

const encode = (tx: Transaction) =>
  (tx.toEnvelope() as xdr.TransactionEnvelopeTx).v1.tx.operations.map((op) => op.toXdr('hex')).join();

const isCreation = (op: Transaction['operations'][number], address: string) => op.type === 'createAccount' && op.destination === address;

const tooShort = (elderLedger: number): Finding => ({
  status: 'unknown',
  detail: `The history server only goes back to ledger ${elderLedger}. An older permission could still be alive.`,
});

/**
 * Decides whether anybody could have used the address's key.
 *
 * The danger is a creator who opens the account early, approves a thief on a
 * token contract, merges the account away and then stages a clean birth: such an
 * approval outlives the merge. So the first creation has to be the birth, and the
 * address must not have done anything before it.
 */
export function bornClean(o: {
  history: History | undefined;
  ledger: number;
  address: string;
  passphrase: string;
  /** What its birth has to look like; `undefined` when that could not be worked out. */
  birth: xdr.Operation[] | undefined;
  /** Hashes of the transactions it was born to make. */
  known: Set<string>;
  /** Ledgers a permission can live at most, if the network has raised that since. */
  longestLife?: number;
}): Finding {
  const { history, address, passphrase, birth, known } = o;
  const longest = Math.max(LONGEST_PERMISSION, o.longestLife ?? 0);
  if (!history) return { status: 'unknown', detail: 'The history server did not answer, so its past was not checked.' };

  const { elderLedger } = history;
  // Anything the server has already dropped must be too old to matter.
  const reachesFarEnough = elderLedger <= FIRST_LEDGERS || elderLedger + longest < o.ledger;

  for (const { hash, envelope } of history.transactions) {
    const parsed = TransactionBuilder.fromXDR(envelope, passphrase);
    const tx = parsed instanceof FeeBumpTransaction ? parsed.innerTransaction : parsed;

    if (tx.operations.some((op) => isCreation(op, address))) {
      if (!birth || encode(tx) !== birth.map((op) => op.toXdr('hex')).join()) {
        return {
          status: 'fail',
          detail: `The address was created by ${hash}, which is not its birth. Whoever held the key then may have left permissions behind.`,
        };
      }
      return reachesFarEnough
        ? { status: 'pass', detail: `Created and closed in one transaction, ${hash}. It did nothing before that.` }
        : tooShort(elderLedger);
    }

    const acted = [tx.source, ...tx.operations.map((op) => op.source ?? tx.source)].some((s) => base(s) === address);
    if (acted && !known.has(hashOf(tx))) {
      return { status: 'fail', detail: `The address already acted in ${hash}, which it was not born to do. Its key was in use.` };
    }
  }

  if (!history.complete) {
    return { status: 'unknown', detail: 'Its history is too long to read to the start, so its past was not checked.' };
  }
  if (!reachesFarEnough) return tooShort(elderLedger);
  if (elderLedger <= FIRST_LEDGERS) {
    return { status: 'unknown', detail: 'The history server knows no transaction that created this address.' };
  }
  return {
    status: 'pass',
    detail: `Older than the history server, which starts at ledger ${elderLedger}. No permission from before that can still be alive.`,
  };
}

interface HorizonPage {
  _embedded: { records: { hash: string; ledger: number; envelope_xdr: string; paging_token: string }[] };
}

const PAGE = 200;
const MAX_PAGES = 10;

/** Reads from the history server; `undefined` when it cannot answer, so checks report `unknown`. */
export async function horizon<T>(net: Network, path: string): Promise<T | undefined> {
  try {
    const response = await fetch(`${net.horizonUrl}${path}`, { signal: AbortSignal.timeout(20_000) });
    return response.ok ? ((await response.json()) as T) : undefined;
  } catch {
    return undefined;
  }
}

/** Reads the past of an address up to its creation, or up to `MAX_PAGES` pages. */
export async function readHistory(net: Network, address: string): Promise<History | undefined> {
  const root = await horizon<{ history_elder_ledger: number }>(net, '/');
  if (!root) return undefined;
  const past: History = { transactions: [], complete: false, elderLedger: root.history_elder_ledger };
  let cursor = '';
  for (let page = 0; page < MAX_PAGES; page++) {
    const path = `/accounts/${address}/transactions?order=asc&limit=${PAGE}&cursor=${cursor}`;
    const records = (await horizon<HorizonPage>(net, path))?._embedded.records;
    if (!records) return undefined;
    for (const { hash, ledger, envelope_xdr: envelope } of records) {
      past.transactions.push({ hash, ledger, envelope });
      const { operations } = TransactionBuilder.fromXDR(envelope, net.passphrase);
      if (operations.some((op) => op.type === 'createAccount' && op.destination === address)) {
        return { ...past, complete: true };
      }
    }
    if (records.length < PAGE) return { ...past, complete: true };
    cursor = records[records.length - 1]!.paging_token;
  }
  return past;
}
