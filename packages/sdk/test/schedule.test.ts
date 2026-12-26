import { describe, expect, it } from 'vitest';
import { Networks } from '@stellar/stellar-sdk';
import { deriveChain, hashOf } from '../src/derive.js';
import { due, expectedSigners, renewalsLeft } from '../src/schedule.js';
import { ADDRESS, FORWARDER, RECOVERY, WASM, samplePlan } from './fixtures.js';

const plan = samplePlan({ start: 1_000, every: 10, life: 25, links: 7, exit: { key: RECOVERY, gap: 100 } });
const chain = deriveChain({ passphrase: Networks.TESTNET, forwarder: FORWARDER, wasmHash: WASM, address: ADDRESS, plan });
const at = (used: number, ledger: number) =>
  due(chain, plan.base + BigInt(used), ledger).map((s) => `${s.kind} ${s.link}`);

describe('due', () => {
  it('asks for nothing before a link opens', () => {
    expect(at(0, 999)).toEqual([]);
    expect(at(2, 1_009)).toEqual([]);
  });

  it('asks for the first allowance, then for one pair per link', () => {
    expect(at(0, 1_000)).toEqual(['arm 0']);
    expect(at(2, 1_010)).toEqual(['signer 1', 'arm 1']);
    expect(at(3, 1_010)).toEqual(['arm 1']);
    expect(at(4, 1_019)).toEqual([]);
  });

  it('skips a missed allowance but no signer transaction', () => {
    expect(at(2, 1_020)).toEqual(['signer 1', 'signer 2', 'arm 2']);
    expect(at(3, 1_020)).toEqual(['signer 2', 'arm 2']);
  });

  it('recovers after a long silence', () => {
    expect(at(2, 1_055)).toEqual(['signer 1', 'signer 2', 'signer 3', 'signer 4', 'signer 5', 'arm 5']);
  });

  it('ends with the last link', () => {
    expect(at(13, 1_084)).toEqual(['arm 6']);
    expect(at(14, 1_084)).toEqual([]);
  });

  it('does not waste a fee on an allowance that already ran out', () => {
    expect(at(13, 1_085)).toEqual([]);
  });
});

describe('renewalsLeft', () => {
  it('counts a renewal that is unlocked but was not run yet', () => {
    const left = (used: number) => renewalsLeft(chain, plan.base + BigInt(used));
    expect([0, 2, 3, 4, 12, 13, 14].map(left)).toEqual([7, 6, 6, 5, 1, 1, 0]);
  });
});

describe('expectedSigners', () => {
  const sorted = (...txs: { hash(): Uint8Array }[]) => txs.map(hashOf).sort();
  const at = (used: number) => expectedSigners(chain, plan.base + BigInt(used));
  const { links, exitTx } = chain;

  it('follows the sequence number', () => {
    expect(at(0)).toEqual(sorted(links[0]!.armTx, links[1]!.signerTx!, exitTx!));
    expect(at(2)).toEqual(sorted(links[1]!.signerTx!, exitTx!));
    expect(at(3)).toEqual(sorted(links[1]!.armTx, links[2]!.signerTx!, exitTx!));
    expect(at(4)).toEqual(sorted(links[2]!.signerTx!, exitTx!));
    expect(at(13)).toEqual(sorted(links[6]!.armTx, exitTx!));
    expect(at(14)).toEqual(sorted(exitTx!));
  });

  it('expects nothing it can vouch for outside the chain', () => {
    expect(at(-1)).toEqual([]);
    expect(at(1 << 24)).toEqual([]);
  });
});
