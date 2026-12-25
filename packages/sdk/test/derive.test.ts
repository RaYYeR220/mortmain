import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { Networks, StrKey, type Operation, type Transaction, type xdr } from '@stellar/stellar-sdk';
import { deriveChain, hashOf, lifetimes, type DeriveInput } from '../src/derive.js';
import { PlanError, type Plan } from '../src/plan.js';
import { armFee } from '../src/resources.js';
import { ADDRESS, FORWARDER, RECOVERY, USDC_ID, WASM, XLM_ID, samplePlan } from './fixtures.js';

const input = (change: Partial<Plan> = {}): DeriveInput => ({
  passphrase: Networks.TESTNET,
  forwarder: FORWARDER,
  wasmHash: WASM,
  address: ADDRESS,
  plan: samplePlan(change),
});

const conditionsOf = (tx: Transaction) => {
  const { cond } = (tx.toEnvelope() as xdr.TransactionEnvelopeTx).v1.tx;
  return (cond as xdr.PreconditionsV2Arm).v2;
};

const signerOps = (tx: Transaction) =>
  (tx.operations as Operation.SetOptions[]).map((op) => {
    const s = op.signer as { preAuthTx: Uint8Array; weight: number };
    return `${s.weight ? '+' : '-'}${Array.from(s.preAuthTx, (b) => b.toString(16).padStart(2, '0')).join('')}`;
  });

describe('deriveChain', () => {
  it('gives the same 456 links every time, in under 3 seconds', () => {
    const t0 = performance.now();
    const chain = deriveChain(input());
    expect(performance.now() - t0).toBeLessThan(3_000);
    expect(chain.links).toHaveLength(456);
    expect(deriveChain(input()).digest).toBe(chain.digest);
  });

  it('changes completely when any field of the plan changes', () => {
    const small = { links: 3 };
    const changes: Partial<Plan>[] = [
      {},
      { to: XLM_ID },
      { tokens: [XLM_ID, USDC_ID] },
      { tokens: [USDC_ID] },
      { start: 6_441_901 },
      { every: 1_382_401 },
      { life: 3_000_001 },
      { links: 4 },
      { base: (6_442_900n << 32n) + 1n },
      { floor: 1n },
      { exit: { key: RECOVERY, gap: 5_000_000 } },
      { exit: { key: RECOVERY, gap: 5_000_001 } },
    ];
    const digests = changes.map((c) => deriveChain(input({ ...small, ...c })).digest);
    expect(new Set(digests).size).toBe(changes.length);
  });

  it('arms the next two transactions and drops the stale one', () => {
    const { links } = deriveChain(input({ links: 3 }));
    const [a, b, c] = links as [(typeof links)[0], (typeof links)[0], (typeof links)[0]];
    expect(a.signerTx).toBeUndefined();
    expect(signerOps(b.signerTx!)).toEqual([
      `-${hashOf(a.armTx)}`,
      `+${hashOf(b.armTx)}`,
      `+${hashOf(c.signerTx!)}`,
    ]);
    expect(signerOps(c.signerTx!)).toEqual([`-${hashOf(b.armTx)}`, `+${hashOf(c.armTx)}`]);
  });

  it('opens each link at its own ledger and never closes it', () => {
    const plan = samplePlan({ links: 3 });
    const { links } = deriveChain(input({ links: 3 }));
    links.forEach((link, k) => {
      const opens = plan.start + k * plan.every;
      expect([link.opensAt, link.until]).toEqual([opens, opens + plan.life]);
      for (const tx of [link.signerTx, link.armTx]) {
        if (!tx) continue;
        expect(tx.ledgerBounds).toEqual({ minLedger: opens, maxLedger: 0 });
        // Read from the envelope: the SDK's getter hides a minimum of zero.
        expect(conditionsOf(tx).minSeqNum).toBe(0n);
        expect(tx.timeBounds).toEqual({ minTime: '0', maxTime: '0' });
      }
      expect(BigInt(link.armTx.sequence)).toBe(plan.base + BigInt(2 * k + 2));
      if (link.signerTx) expect(BigInt(link.signerTx.sequence)).toBe(plan.base + BigInt(2 * k + 1));
    });
  });

  it('authorises four lifetimes, down to what the network rules always allow', () => {
    const plan = samplePlan({ links: 2 });
    const [link] = deriveChain(input({ links: 2 })).links;
    const [op] = link!.armTx.operations as Operation.InvokeHostFunction[];
    const calls = op!.auth![0]!.rootInvocation.subInvocations.map(({ function: f }) => {
      const { args } = (f as xdr.SorobanAuthorizedFunctionContractFn).contractFn;
      return (args.at(-1) as xdr.ScValU32).u32;
    });
    const ends = lifetimes(link!.until, plan.life);
    expect(ends).toEqual([0, 750_000, 1_500_000, 2_250_000].map((less) => link!.until - less));
    expect(calls).toEqual(ends.flatMap((end) => plan.tokens.map(() => end)));
    expect(ends[2]).toBeGreaterThan(link!.opensAt + plan.every);
    expect(ends[3]! - link!.opensAt).toBeLessThan(1_054_080);
  });

  it('sets fees that only a sponsor can cover', () => {
    for (const { signerTx, armTx } of deriveChain(input({ links: 3 })).links) {
      if (signerTx) expect(signerTx.fee).toBe('0');
      expect(armTx.fee).toBe(String(armFee(2)));
    }
  });

  it('adds the recovery key only through a transaction that waits and that the key itself signs', () => {
    expect(deriveChain(input({ links: 2 })).exitTx).toBeUndefined();
    const { exitTx } = deriveChain(input({ links: 2, exit: { key: RECOVERY, gap: 5_000_000 } }));
    expect(exitTx!.minAccountSequenceLedgerGap).toBe(5_000_000);
    const required = conditionsOf(exitTx!).extraSigners as xdr.SignerKeyEd25519[];
    expect(required.map((s) => StrKey.encodeEd25519PublicKey(s.ed25519.toXdr() as never))).toEqual([RECOVERY]);
    expect((exitTx!.operations[0] as Operation.SetOptions).signer).toMatchObject({
      ed25519PublicKey: RECOVERY,
      weight: 1,
    });
  });

  it('refuses a hostile plan before doing any work', () => {
    expect(() => deriveChain(input({ links: 4_000_000_000 }))).toThrow(PlanError);
    expect(() => deriveChain(input({ to: ADDRESS }))).toThrow(PlanError);
  });

  it('matches the published vectors', () => {
    const vectors = JSON.parse(readFileSync(new URL('../vectors/v1.json', import.meta.url), 'utf8'));
    expect(vectors).toHaveLength(3);
    for (const v of vectors) {
      const plan = { ...v.input.plan, base: BigInt(v.input.plan.base), floor: BigInt(v.input.plan.floor) };
      const chain = deriveChain({ ...v.input, plan });
      expect(chain.digest).toBe(v.digest);
      for (const [index, hashes] of Object.entries<{ signerTx?: string; armTx: string }>(v.links)) {
        const link = chain.links[Number(index)]!;
        expect(hashOf(link.armTx)).toBe(hashes.armTx);
        expect(link.signerTx && hashOf(link.signerTx)).toBe(hashes.signerTx);
      }
      expect(chain.exitTx && hashOf(chain.exitTx)).toBe(v.exitTx);
    }
  });
});
