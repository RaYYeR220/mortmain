import type { Transaction } from '@stellar/stellar-sdk';
import { hashOf, type Chain } from './derive.js';

export interface Step {
  kind: 'signer' | 'arm';
  link: number;
  tx: Transaction;
}

/** The last link that is open at `ledger`, or -1 before the first one. */
export function openLink(chain: Chain, ledger: number): number {
  const { start, every, links } = chain.input.plan;
  if (ledger < start) return -1;
  return every === 0 ? links - 1 : Math.min(links - 1, Math.floor((ledger - start) / every));
}

/**
 * What has to be submitted now, in order, for the address to be renewed.
 *
 * After missed renewals the signer transactions still have to run one by one,
 * because each one unlocks the next. The allowances in between are skipped:
 * only the newest one matters. One that has already run out is never asked for.
 */
export function due(chain: Chain, sequence: bigint, ledger: number): Step[] {
  const last = openLink(chain, ledger);
  if (last < 0) return [];
  const { base } = chain.input.plan;
  const pending = (tx: Transaction) => BigInt(tx.sequence) > sequence && sequence >= base;
  const steps: Step[] = [];
  for (const { index, signerTx } of chain.links.slice(1, last + 1)) {
    if (signerTx && pending(signerTx)) steps.push({ kind: 'signer', link: index, tx: signerTx });
  }
  const { armTx, until } = chain.links[last]!;
  if (until > ledger && pending(armTx)) steps.push({ kind: 'arm', link: last, tx: armTx });
  return steps;
}

/** Renewals that can still be run, now or later, for an account at this sequence number. */
export function renewalsLeft(chain: Chain, sequence: bigint): number {
  return chain.links.filter(({ signerTx }) => signerTx && BigInt(signerTx.sequence) > sequence).length;
}

/** Hashes that must be the account's only signers at this sequence number. */
export function expectedSigners(chain: Chain, sequence: bigint): string[] {
  const { base, links } = chain.input.plan;
  const used = Number(sequence - base);
  const current = Math.max(0, Math.floor((used - 1) / 2));
  const armUsed = used === 2 * current + 2;
  const hashes: string[] = [];
  if (used < 0 || current >= links) return hashes;
  if (!armUsed) hashes.push(hashOf(chain.links[current]!.armTx));
  const next = chain.links[current + 1]?.signerTx;
  if (next) hashes.push(hashOf(next));
  if (chain.exitTx) hashes.push(hashOf(chain.exitTx));
  return hashes.sort();
}
