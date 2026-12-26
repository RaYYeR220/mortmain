import { describe, expect, it } from 'vitest';
import { Account, Asset, Claimant, MuxedAccount, Operation, TransactionBuilder, type xdr } from '@stellar/stellar-sdk';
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
    baseReserve: 5_000_000n,
    account: {
      sequence,
      xlm: plan.floor,
      masterWeight: 0,
      thresholds: [1, 1, 1],
      signers: expectedSigners(chain, sequence).map((key) => ({ type: 'preauth', key, weight: 1 })),
      subentries: 2 + (exit ? 1 : 0),
      sponsored: 0,
      sponsoring: 0,
      sellingLiabilities: 0n,
    },
    plan: { plan, liveUntil: 3_000_000 },
    forwarderCode: WASM,
    forwarderLiveUntil: 3_000_000,
    tokensLiveUntil: 3_000_000,
    walletMayHold: { [USDC_ID]: true, [XLM_ID]: true },
    allowances: { [USDC_ID]: { amount: 1n, until }, [XLM_ID]: { amount: 1n, until } },
    trustlines: [{ token: USDC_ID, code: 'USDC', issuer: USDC.issuer!, authorized: true, clawback: false }],
    history: {
      transactions: [{ hash: 'birth', ledger: 1_001, envelope: birth.toEnvelope().toXdr('base64') }],
      complete: true,
      elderLedger: 128,
    },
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
    expect(report.checks).toHaveLength(12);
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
    ['a sponsored reserve', 'nothing-attached', (f) => { f.account!.sponsored = 1; }],
    ['a reserve paid for somebody else', 'nothing-attached', (f) => { f.account!.sponsoring = 1; }],
    ['an open offer', 'nothing-attached', (f) => { f.account!.subentries += 1; }],
    ['XLM promised to an offer', 'nothing-attached', (f) => { f.account!.sellingLiabilities = 1n; }],
    ['less XLM than the reserve', 'reserve', (f) => { f.account!.xlm -= 1n; }],
    ['a frozen trustline', 'trustlines', (f) => { f.trustlines![0]!.authorized = false; }],
    ['a token that would get stuck', 'trustlines', (f) => { f.trustlines!.push({ token: WALLET, code: 'ODD', issuer: RECOVERY, authorized: true, clawback: false }); }],
    ['an endless plan', 'plan-bound', (f) => { f.plan!.plan.links = 4_000_000_000; }],
    ['a plan that would be dark for years', 'plan-bound', (f) => { f.plan!.plan.life = 300_000_000; }],
    ['a sequence number no account can reach', 'plan-bound', (f) => { f.plan!.plan.base = (1n << 63n) - 1n; }],
    ['a network that now asks for a larger reserve', 'reserve', (f) => { f.baseReserve = 20_000_000n; }],
    ['a wallet the issuer does not let in', 'trustlines', (f) => { f.walletMayHold[USDC_ID] = false; }],
    ['no renewal left, although deliveries still work', 'time-left', (f) => {
      const { plan } = f.plan!;
      f.account!.sequence = plan.base + BigInt(2 * plan.links);
    }],
  ];
  it.each(cases)('%s', (_, id, change) => {
    const { verdict, failed } = after(change);
    expect(failed).toContain(id);
    expect(verdict).toBe('broken');
  });
});

describe('history', () => {
  const past = (...envelopes: string[]) =>
    envelopes.map((envelope, i) => ({ hash: `earlier-${i}`, ledger: 200 + i, envelope }));
  const verdictOf = (change: (f: ChainFacts) => void) => {
    const { verdict, report } = after(change);
    return [verdict, report.checks.find((c) => c.id === 'born-clean')!.status];
  };
  const muxed = new MuxedAccount(new Account(ADDRESS, '0'), '7').accountId();
  const claimable = Operation.createClaimableBalance({
    asset: Asset.native(),
    amount: '1',
    claimants: [new Claimant(ADDRESS)],
  });

  it('fails an address that was created before its birth', () => {
    expect(verdictOf((f) => {
      const create = envelopeOf(Operation.createAccount({ destination: ADDRESS, startingBalance: '5' }));
      f.history!.transactions.unshift(...past(create));
    })).toEqual(['broken', 'fail']);
  });

  it('is not distracted by harmless transactions placed in front', () => {
    const create = envelopeOf(Operation.createAccount({ destination: ADDRESS, startingBalance: '5' }));
    expect(verdictOf((f) => { f.history!.transactions.unshift(...past(envelopeOf(claimable), create)); })).toEqual(['broken', 'fail']);
    expect(verdictOf((f) => { f.history!.transactions.unshift(...past(envelopeOf(claimable))); })).toEqual(['sound', 'pass']);
  });

  it('fails an address that acted before its birth, also under a muxed name', () => {
    for (const source of [ADDRESS, muxed]) {
      expect(verdictOf((f) => {
        const merge = envelopeOf(Operation.accountMerge({ source, destination: RECOVERY }));
        f.history!.transactions.unshift(...past(merge));
      })).toEqual(['broken', 'fail']);
    }
  });

  it('fails a birth with one operation too many', () => {
    expect(verdictOf((f) => {
      const [birth] = f.history!.transactions;
      const tx = TransactionBuilder.fromXDR(birth!.envelope, net.passphrase);
      const ops = (tx.toEnvelope() as xdr.TransactionEnvelopeTx).v1.tx.operations;
      birth!.envelope = envelopeOf(...ops, Operation.setOptions({ source: ADDRESS, homeDomain: 'example.com' }));
    })).toEqual(['broken', 'fail']);
  });

  it('never passes what it could not read', () => {
    expect(verdictOf((f) => { delete f.history; })).toEqual(['unverified', 'unknown']);
    expect(verdictOf((f) => { f.history = { transactions: [], complete: false, elderLedger: 128 }; })).toEqual(['unverified', 'unknown']);
    expect(verdictOf((f) => { f.history = { transactions: [], complete: true, elderLedger: 10_000 }; })).toEqual(['unverified', 'unknown']);
    expect(verdictOf((f) => { f.history = { transactions: [], complete: true, elderLedger: 128 }; })).toEqual(['unverified', 'unknown']);
  });

  it('does not trust a clean birth when the server forgot what came before', () => {
    expect(verdictOf((f) => { f.history!.elderLedger = 900; })).toEqual(['unverified', 'unknown']);
  });

  it('accepts an address older than the server once no permission can be left', () => {
    const old = (f: ChainFacts) => {
      f.ledger = 3_111_500;
      f.history = { transactions: [], complete: true, elderLedger: 1_000 };
    };
    expect(verdictOf(old)[1]).toBe('pass');
    expect(verdictOf((f) => {
      old(f);
      f.history!.transactions = past(envelopeOf(Operation.setOptions({ source: ADDRESS, masterWeight: 0 })));
    })).toEqual(['broken', 'fail']);
  });
});

describe('things to know that are not failures', () => {
  it('shows a recovery key', () => {
    const { verdict, warned, report } = after(() => {}, { key: RECOVERY, gap: 5_000_000 });
    expect(warned).toEqual(['recovery-exit']);
    expect(verdict).toBe('warning');
    expect(report.checks.find((c) => c.id === 'recovery-exit')!.detail).toContain(RECOVERY);
  });

  it('fails an address whose chain is used up', () => {
    const { verdict, failed } = after((f) => {
      const { plan } = f.plan!;
      f.account!.sequence = plan.base + BigInt(2 * plan.links);
      f.account!.signers = [];
      f.account!.subentries = 1;
      f.allowances = {};
    });
    expect(failed).toContain('allowance-live');
    expect(verdict).toBe('broken');
  });

  it('shows an allowance that ran out, storage near its end, and clawback', () => {
    expect(after((f) => { f.allowances[USDC_ID]!.until = 17_999; }).warned).toEqual(['allowance-live']);
    expect(after((f) => { f.allowances = {}; }).warned).toEqual(['allowance-live']);
    expect(after((f) => { f.plan!.liveUntil = 20_000; }).warned).toEqual(['storage-ttl']);
    expect(after((f) => { f.tokensLiveUntil = 20_000; }).warned).toEqual(['storage-ttl']);
    expect(after((f) => { f.trustlines![0]!.clawback = true; }).warned).toEqual(['trustlines']);
  });
});

describe('the reserve when the network asks for more', () => {
  /** The reserve check of an address that holds this much while accounts have to keep 2.6 times as much. */
  const reserve = (xlm: bigint) => {
    const { verdict, report } = after((f) => { f.baseReserve = 13_000_000n; f.account!.xlm = xlm; });
    return [verdict, report.checks.find((c) => c.id === 'reserve')!.detail];
  };

  it('is broken until somebody sends what is missing, and a note afterwards', () => {
    expect(reserve(60_000_000n)).toEqual(['broken', 'Holds 6 XLM, needs 6.5 XLM. Anyone can send it the rest.']);
    expect(reserve(64_999_999n)[0]).toBe('broken');
    expect(reserve(65_000_000n)).toEqual(['warning', expect.stringMatching(/^Needs 6.5 XLM and holds 6.5 XLM\. It was planned with 6 XLM/)]);
  });
});

describe('how long an address lasts', () => {
  const lasts = (ledger: number) => {
    const { report } = after((f) => { f.ledger = ledger; });
    return report.checks.find((c) => c.id === 'time-left')!;
  };

  it('counts the renewals that are left and says when the last one ends', () => {
    expect(lasts(18_000)).toMatchObject({ status: 'pass', detail: '3 renewals left, enough for 1.1 years.' });
  });

  it('warns in the last year', () => {
    expect(lasts(1_000_000)).toMatchObject({ status: 'warn', detail: expect.stringMatching(/^3 renewals left, enough for 355 days\./) });
  });
});

describe('XLM on an address that does not list it', () => {
  it('is a warning, because anybody can send XLM and nobody could get it out', () => {
    const { plan, chain } = (() => {
      const listed = healthy().plan!.plan;
      const plan = { ...listed, tokens: [USDC_ID] };
      return { plan, chain: deriveChain({ passphrase: net.passphrase, forwarder: FORWARDER, wasmHash: WASM, address: ADDRESS, plan }) };
    })();
    const { report } = after((f) => {
      f.plan!.plan = plan;
      f.account!.signers = expectedSigners(chain, f.account!.sequence).map((key) => ({ type: 'preauth', key, weight: 1 }));
      const birth = buildBirth({ net, funder: new Account(RECOVERY, '5'), address: ADDRESS, assets: [USDC], plan, chain });
      f.history!.transactions[0]!.envelope = birth.toEnvelope().toXdr('base64');
    });
    expect(report.checks.filter((c) => c.status !== 'pass').map((c) => [c.id, c.status])).toEqual([['trustlines', 'warn']]);
  });
});

describe('accounts that are something else', () => {
  it('does not crash on an ordinary or missing account', () => {
    expect(after((f) => { delete f.plan; }).report).toMatchObject({ verdict: 'not-mortmain', checks: [] });
    expect(after((f) => { delete f.account; }).report).toMatchObject({ verdict: 'not-mortmain', checks: [] });
  });
});
