import {
  Asset,
  FeeBumpTransaction,
  TransactionBuilder,
  extractBaseAddress,
  type Transaction,
  type xdr,
} from '@stellar/stellar-sdk';
import { birthOperations } from './birth.js';
import { hashOf, type Chain } from './derive.js';

/** The longest an allowance can live on Stellar: the maximum entry lifetime, in ledgers. */
const MAX_PERMISSION = 3_110_400;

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
  /** In the order of the plan's tokens; `undefined` where the asset is not known. */
  assets: (Asset | undefined)[];
  chain: Chain;
}): Finding {
  const { history, address, assets, chain } = o;
  const { passphrase, plan } = chain.input;
  if (!history) return { status: 'unknown', detail: 'The history server did not answer, so its past was not checked.' };

  const links = new Set(chain.links.flatMap((l) => [l.signerTx, l.armTx]).filter((t) => t !== undefined).map(hashOf));

  for (const { hash, envelope } of history.transactions) {
    const parsed = TransactionBuilder.fromXDR(envelope, passphrase);
    const tx = parsed instanceof FeeBumpTransaction ? parsed.innerTransaction : parsed;

    if (tx.operations.some((op) => isCreation(op, address))) {
      const birth =
        assets.every((a) => a !== undefined) &&
        encode(tx) === birthOperations(address, assets as Asset[], plan, chain).map((op) => op.toXdr('hex')).join();
      return birth
        ? { status: 'pass', detail: `Created and closed in one transaction, ${hash}. It did nothing before that.` }
        : { status: 'fail', detail: `The address was created by ${hash}, which is not its birth. Whoever held the key then may have left permissions behind.` };
    }

    const acted = [tx.source, ...tx.operations.map((op) => op.source ?? tx.source)].some((s) => base(s) === address);
    if (acted && !links.has(hashOf(tx))) {
      return { status: 'fail', detail: `The address already acted in ${hash}, outside its renewal chain. Its key was in use.` };
    }
  }

  if (!history.complete) {
    return { status: 'unknown', detail: 'Its history is too long to read to the start, so its past was not checked.' };
  }
  if (history.elderLedger + MAX_PERMISSION < o.ledger) {
    return {
      status: 'pass',
      detail: `Older than the history server, which starts at ledger ${history.elderLedger}. No permission from before that can still be alive.`,
    };
  }
  return { status: 'unknown', detail: 'The history server does not have its creation, so its past was not checked.' };
}
