import { describe, expect, it } from 'vitest';
import { Account, Asset, Operation, TransactionBuilder } from '@stellar/stellar-sdk';
import { judge, type ChainFacts, type CheckId } from '../src/audit.js';
import { buildBirth, newPlan } from '../src/birth.js';
import { deriveChain } from '../src/derive.js';
import { TESTNET } from '../src/network.js';
import type { Plan } from '../src/plan.js';
import { expectedSigners } from '../src/schedule.js';
import { ADDRESS, FORWARDER, RECOVERY, USDC, USDC_ID, WALLET, WASM, XLM_ID } from './fixtures.js';

const net = { ...TESTNET, forwarder: FORWARDER, wasmHash: WASM };
const assets = [USDC, Asset.native()];

/** A healthy address, one day after its birth. */
function healthy(exit?: Plan['exit']): ChainFacts {
  const plan = newPlan({ net, latestLedger: 999, to: WALLET, assets, schedule: { links: 4 }, ...(exit && { exit }) });
  const chain = deriveChain({ passphrase: net.passphrase, forwarder: FORWARDER, wasmHash: WASM, address: ADDRESS, plan });
  const birth = buildBirth({ net, funder: new Account(RECOVERY, '5'), address: ADDRESS, assets, plan, chain });
  const sequence = plan.base + 2n;
  const until = plan.start + plan.life;
  return {
    address: ADDRESS,
    ledger: 18_000,
    account: {
      sequence,
      xlm: plan.floor,
      masterWeight: 0,
      thresholds: [1, 1, 1],
      signers: expectedSigners(chain, sequence).map((key) => ({ type: 'preauth', key, weight: 1 })),
      subentries: 2,
      sponsored: 0,
    },
    plan: { plan, liveUntil: 3_000_000 },
    forwarderCode: WASM,
    forwarderLiveUntil: 3_000_000,
    allowances: { [USDC_ID]: { amount: 1n, until }, [XLM_ID]: { amount: 1n, until } },
    trustlines: [{ token: USDC_ID, code: 'USDC', issuer: USDC.issuer, authorized: true, clawback: false }],
    firstTx: { hash: 'birth', ledger: 1_001, envelope: birth.toEnvelope().toXdr('base64') },
  };
}

function after(change: (facts: ChainFacts) => void, exit?: Plan['exit']) {
  const facts = healthy(exit);
  change(facts);
  const report = judge(net, facts);
  const not = (status: string) => report.checks.filter((c) => c.status === status).map((c) => c.id);
  return { report, verdict: report.verdict, failed: not('fail'), warned: not('warn'), unknown: not('unknown') };
}

const envelopeOf = (...ops: Parameters<TransactionBuilder['addOperation']>[0][]) => {
  const builder = new TransactionBuilder(new Account(RECOVERY, '5'), { fee: '100', networkPassphrase: net.passphrase });
  ops.forEach((op) => builder.addOperation(op));
  return builder.setTimeout(0).build().toEnvelope().toXdr('base64');
};

describe('a healthy address', () => {
  it('passes every check', () => {
    const { report } = after(() => {});
    expect(report.checks.filter((c) => c.status !== 'pass')).toEqual([]);
    expect(report.checks).toHaveLength(11);
    expect(report).toMatchObject({ verdict: 'sound', armedUntil: 3_001_000, nextOpensAt: 1_383_400, linksLeft: 3 });
  });
});

describe('a broken guarantee is always named', () => {
  const cases: [string, CheckId, (f: ChainFacts) => void][] = [
    ['the key still has weight', 'key-dead', (f) => { f.account!.masterWeight = 1; }],
    ['a threshold of zero', 'key-dead', (f) => { f.account!.thresholds = [0, 1, 1]; }],
    ['an extra key', 'signers-derived', (f) => { f.account!.signers.push({ type: 'ed25519', key: RECOVERY, weight: 1 }); }],
    ['a missing signer', 'signers-derived', (f) => { f.account!.signers.pop(); }],
    ['a sequence number outside the chain', 'signers-derived', (f) => { f.account!.sequence += 1n << 24n; }],
    ['another wallet in the plan', 'signers-derived', (f) => { f.plan!.plan.to = USDC_ID; }],
    ['one ledger more between renewals', 'signers-derived', (f) => { f.plan!.plan.every += 1; }],
    ['other code in the forwarder', 'forwarder-code', (f) => { f.forwarderCode = 'cd'.repeat(32); }],
    ['no code in the forwarder', 'forwarder-code', (f) => { delete f.forwarderCode; }],
    ['a sponsored reserve', 'no-sponsor', (f) => { f.account!.sponsored = 1; }],
    ['less XLM than the reserve', 'reserve', (f) => { f.account!.xlm -= 1n; }],
    ['a plan that keeps no reserve', 'reserve', (f) => { f.plan!.plan.floor = 0n; }],
    ['a frozen trustline', 'trustlines', (f) => { f.trustlines![0]!.authorized = false; }],
    ['a token that would get stuck', 'trustlines', (f) => { f.trustlines!.push({ token: WALLET, code: 'ODD', issuer: RECOVERY, authorized: true, clawback: false }); }],
    ['an endless plan', 'plan-bound', (f) => { f.plan!.plan.links = 4_000_000_000; }],
  ];
  it.each(cases)('%s', (_, id, change) => {
    const { verdict, failed } = after(change);
    expect(failed).toContain(id);
    expect(verdict).toBe('broken');
  });
});

describe('history', () => {
  it('fails an address that existed before its birth', () => {
    const { verdict, failed } = after((f) => {
      f.firstTx!.envelope = envelopeOf(Operation.createAccount({ destination: ADDRESS, startingBalance: '5' }));
    });
    expect(failed).toEqual(['born-clean']);
    expect(verdict).toBe('broken');
  });

  it('fails a birth with one operation too many', () => {
    const { failed } = after((f) => {
      const tx = TransactionBuilder.fromXDR(f.firstTx!.envelope, net.passphrase);
      const ops = (tx.toEnvelope() as never as { v1: { tx: { operations: never[] } } }).v1.tx.operations;
      f.firstTx!.envelope = envelopeOf(...ops, Operation.setOptions({ source: ADDRESS, homeDomain: 'example.com' }));
    });
    expect(failed).toEqual(['born-clean']);
  });

  it('says so when it cannot tell', () => {
    for (const change of [
      (f: ChainFacts) => { delete f.firstTx; },
      (f: ChainFacts) => { f.firstTx!.envelope = envelopeOf(Operation.bumpSequence({ bumpTo: '9' })); },
    ]) {
      const { verdict, unknown } = after(change);
      expect(unknown).toEqual(['born-clean']);
      expect(verdict).toBe('warning');
    }
  });
});

describe('things to know that are not failures', () => {
  it('shows a recovery key', () => {
    const { verdict, warned, report } = after(() => {}, { key: RECOVERY, gap: 5_000_000 });
    expect(warned).toEqual(['recovery-exit']);
    expect(verdict).toBe('warning');
    expect(report.checks.find((c) => c.id === 'recovery-exit')!.detail).toContain(RECOVERY);
  });

  it('shows an allowance that ran out, storage near its end, and clawback', () => {
    expect(after((f) => { f.allowances[USDC_ID]!.until = 17_999; }).warned).toEqual(['allowance-live']);
    expect(after((f) => { f.allowances = {}; }).warned).toEqual(['allowance-live']);
    expect(after((f) => { f.plan!.liveUntil = 20_000; }).warned).toEqual(['storage-ttl']);
    expect(after((f) => { f.trustlines![0]!.clawback = true; }).warned).toEqual(['trustlines']);
  });
});

describe('accounts that are something else', () => {
  it('does not crash on an ordinary or missing account', () => {
    expect(after((f) => { delete f.plan; }).report).toMatchObject({ verdict: 'not-mortmain', checks: [] });
    expect(after((f) => { delete f.account; }).report).toMatchObject({ verdict: 'not-mortmain', checks: [] });
  });
});
