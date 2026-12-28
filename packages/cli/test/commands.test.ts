import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Keypair } from '@stellar/stellar-sdk';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import * as sdk from 'mortmain-sdk';
import { run } from '../src/commands.js';

/** The commands with a made-up network behind them: what they say, save and return. */
vi.mock('mortmain-sdk', async (original) => {
  const real = await original<typeof sdk>();
  const faked = ['openAddress', 'openCourier', 'checkDestination', 'loadChain', 'renew', 'sweepAll', 'missingReserve',
    'recover', 'recoveryOpensAt', 'advance', 'courierOutcome', 'audit'];
  class Client extends real.Client {
    override extendStorage = extendStorage;
    override account = account;
    override boundPlan = boundPlan;
    override areStellarAssets = areStellarAssets;
    override send = send;
  }
  return { ...real, ...Object.fromEntries(faked.map((name) => [name, vi.fn()])), Client };
});
const { extendStorage, account, boundPlan, areStellarAssets, send } = vi.hoisted(() => ({
  extendStorage: vi.fn(), account: vi.fn(), boundPlan: vi.fn(), areStellarAssets: vi.fn(), send: vi.fn(),
}));

const WALLET = 'CCLCHXWYTSBLVEXNR6Z57Q6WNRHKZVPMGRHLX6E466MAP3HEATHFH42Q';
const EXCHANGE = 'GBBD47IF6LWK7P7MDEVSCWR7DPUWV3NY3DTQEVFL4NAT4AQH3ZLLFLA5';
const PAYER = Keypair.random().secret();
const net = sdk.TESTNET;
const usdc = sdk.usdc(net);
const plan = sdk.newPlan({ net, latestLedger: 1_000, to: WALLET, assets: [usdc], schedule: { links: 3 } });
const chain = sdk.deriveChain({ ...net, address: EXCHANGE, plan });
const courier = sdk.deriveCourier({
  net, wallet: WALLET, exchange: EXCHANGE, funder: EXCHANGE, address: 'GA7QYNF7SOWQ3GLR2BGMZEHXAVIRZA4KVWLTJJFC7MGXUA74P7UJVSGZ',
  asset: usdc, amount: 50_000_000n, start: 1_000, salt: 7n, memo: { type: 'text', value: '42' },
});
const ok = { ok: true, hash: 'ab'.repeat(32), ledger: 9 };
const audited = (verdict: sdk.AuditReport['verdict']): sdk.AuditReport => ({ address: EXCHANGE, network: 'testnet', ledger: 1_000, verdict, summary: '', checks: [] });
const failed = (code: string, more = {}) => ({ ok: false, hash: '', code, ...more });

async function cli(args: string) {
  let out = '';
  let err = '';
  const running = run(args.split(' '), {
    out: (t) => { out += t; },
    err: (t) => { err += t; },
    env: { MORTMAIN_PAYER: PAYER, MORTMAIN_RECOVERY: PAYER },
  });
  await vi.runAllTimersAsync();
  return { code: await running, out, err, json: () => out.trim().split('\n').map((line) => JSON.parse(line)) };
}

let home: string;
let before: string;
beforeEach(() => {
  vi.useFakeTimers();
  before = process.cwd();
  home = mkdtempSync(join(tmpdir(), 'mortmain-'));
  process.chdir(home);
  vi.mocked(sdk.loadChain).mockResolvedValue(chain);
  vi.mocked(sdk.renew).mockResolvedValue([]);
  vi.mocked(sdk.sweepAll).mockResolvedValue([]);
  vi.mocked(sdk.missingReserve).mockResolvedValue(0n);
  extendStorage.mockResolvedValue({ ok: true, hash: '' });
  account.mockResolvedValue({});
  areStellarAssets.mockResolvedValue(true);
  vi.mocked(sdk.audit).mockResolvedValue(audited('sound'));
});
afterEach(() => {
  vi.useRealTimers();
  vi.resetAllMocks();
  process.chdir(before);
  rmSync(home, { recursive: true });
});

describe('new', () => {
  const opens = (armed: sdk.Receipt) =>
    vi.mocked(sdk.openAddress).mockImplementation(async (_, o) => {
      o.onPlanned?.(chain);
      const receipts = [{ step: 'born' as const, receipt: ok }, { step: 'armed' as const, receipt: armed }];
      for (const { step, receipt } of receipts) o.onStep?.(step, receipt);
      return { ok: armed.ok, address: EXCHANGE, chain, deadKey: PAYER, receipts };
    });

  it('leaves nothing behind when all went well', async () => {
    opens(ok);
    const { code, out } = await cli(`new --to ${WALLET}`);
    expect([code, readdirSync('.')]).toEqual([0, []]);
    expect(out).toContain(`${EXCHANGE}\nAccepts USDC, XLM and delivers only to ${WALLET}`);
  });

  it('keeps the plan of an address whose first renewal failed, and finishes it later', async () => {
    opens(failed('tx_insufficient_balance'));
    const { code, out } = await cli(`new --to ${WALLET}`);
    const [file] = readdirSync('.');
    expect(code).toBe(1);
    expect(out).toContain(`${EXCHANGE} is not ready. Do not send money to it yet.\nTo finish it, run: mortmain resume ${file}`);
    expect(readFileSync(file!, 'utf8')).not.toContain(PAYER);

    vi.mocked(sdk.renew).mockResolvedValueOnce([{ step: { kind: 'arm', link: 0 } as sdk.Step, receipt: failed('timed_out') }]);
    expect((await cli(`resume ${file}`)).code).toBe(1);
    expect(existsSync(file!)).toBe(true);
    vi.mocked(sdk.renew).mockResolvedValueOnce([{ step: { kind: 'arm', link: 0 } as sdk.Step, receipt: ok }]);
    const later = await cli(`resume ${file}`);
    expect(vi.mocked(sdk.renew).mock.lastCall![1].digest).toBe(chain.digest);
    expect(later.out).toContain(`Is open and delivers only to ${WALLET}`);
    expect([later.code, readdirSync('.')]).toEqual([0, []]);
  });

  it('names the recovery key whenever there is one', async () => {
    const withKey = sdk.deriveChain({ ...net, address: EXCHANGE, plan: { ...plan, exit: { key: EXCHANGE, gap: 20_000_000 } } });
    vi.mocked(sdk.openAddress).mockImplementation(async (_, o) => {
      o.onPlanned?.(withKey);
      return { ok: false, address: EXCHANGE, chain: withKey, deadKey: PAYER, receipts: [] };
    });
    await cli(`new --to ${WALLET}`);
    const [file] = readdirSync('.');
    boundPlan.mockResolvedValueOnce({ plan: withKey.input.plan });
    vi.mocked(sdk.loadChain).mockResolvedValueOnce(withKey);
    vi.mocked(sdk.audit).mockResolvedValueOnce(audited('warning'));
    const { code, out } = await cli(`resume ${file}`);
    expect([code, out]).toEqual([0, expect.stringContaining(`unless the recovery key ${EXCHANGE} takes over after 20000000 ledgers`)]);
  });

  it('says so when the address was never born, or is open already', async () => {
    opens(failed('timed_out'));
    await cli(`new --to ${WALLET}`);
    const [file] = readdirSync('.');
    account.mockResolvedValueOnce(undefined);
    expect(await cli(`resume ${file}`)).toMatchObject({ code: 1, out: expect.stringContaining('nothing was paid for it') });
    boundPlan.mockResolvedValueOnce({ plan });
    expect(await cli(`resume ${file}`)).toMatchObject({ code: 0, out: expect.stringContaining('Is open') });
    expect(sdk.renew).not.toHaveBeenCalled();
  });

  it('believes the network, not the file', async () => {
    opens(failed('timed_out'));
    await cli(`new --to ${WALLET}`);
    const [file] = readdirSync('.');
    boundPlan.mockResolvedValueOnce({ plan });
    const other = sdk.newPlan({ net, latestLedger: 1_000, to: usdc.contractId(net.passphrase), assets: [usdc] });
    vi.mocked(sdk.loadChain).mockResolvedValueOnce(sdk.deriveChain({ ...net, address: EXCHANGE, plan: other }));
    const elsewhere = await cli(`resume ${file}`);
    expect(elsewhere).toMatchObject({ code: 1, err: expect.stringContaining('not with the plan in') });
    expect(elsewhere.out).not.toContain('Is open');

    areStellarAssets.mockResolvedValueOnce(false);
    expect(await cli(`resume ${file}`)).toMatchObject({ code: 1, err: expect.stringContaining('not a built-in Stellar asset') });
    expect(sdk.renew).not.toHaveBeenCalled();
    expect(existsSync(file!)).toBe(true);

    boundPlan.mockResolvedValueOnce({ plan });
    vi.mocked(sdk.audit).mockResolvedValueOnce(audited('broken'));
    const stolen = await cli(`resume ${file}`);
    expect(stolen).toMatchObject({ code: 1, out: expect.stringContaining('BROKEN') });
    expect(stolen.out).not.toContain('Is open');
  });
});

describe('keep', () => {
  /** Runs rounds until the last of these answers was used, then stops with an error only this test knows. */
  async function rounds(answers: (() => Promise<sdk.Receipt>)[]) {
    let out = '';
    const stop = new Error('stop');
    const left = [...answers];
    extendStorage.mockImplementation(() => (left.shift() ?? (() => new Promise(() => {})))());
    void run(['keep', EXCHANGE], { out: (t) => { out += t; }, err: () => {}, env: { MORTMAIN_PAYER: PAYER } }).catch(() => stop);
    await vi.advanceTimersByTimeAsync(answers.length * 60_000 + 1_000);
    return out.trim().split('\n');
  }
  const fine = async () => ({ ok: true, hash: '' });

  it('survives a server that does not answer', async () => {
    expect(await rounds([async () => { throw new Error('fetch failed'); }, fine])).toEqual([
      'This round stopped early: fetch failed. The next one is in 60 seconds.',
      'Nothing to renew yet.',
      'Nothing to deliver.',
    ]);
  });

  it('says every round what is new, and nothing twice', async () => {
    vi.mocked(sdk.sweepAll).mockResolvedValueOnce([]).mockResolvedValueOnce([]).mockResolvedValueOnce([
      { step: plan.tokens[0]!, receipt: { ...ok, returnValue: 250_000_000n } },
    ]);
    const lines = await rounds([fine, fine, fine]);
    expect(lines).toHaveLength(3);
    expect(lines[2]).toMatch(/^ok {4}25 USDC to C/);
  });

  it('warns about a missing reserve before a renewal is due, and fails for it', async () => {
    vi.mocked(sdk.missingReserve).mockResolvedValue(5_000_000n);
    const { code, out } = await cli(`keep ${EXCHANGE} --once`);
    expect(code).toBe(1);
    expect(out).toContain('Send 0.5 XLM to the address');
  });

  it('names a storage extension that was refused', async () => {
    extendStorage.mockResolvedValue(failed('tx_insufficient_balance'));
    const { code, out } = await cli(`keep ${EXCHANGE} --once`);
    expect(code).toBe(1);
    expect(out).toContain('FAIL  storage extended: tx_insufficient_balance (the payer has too little XLM)');
  });

  it('leaves amounts below --at-least alone', async () => {
    await cli(`keep ${EXCHANGE} --once`);
    await cli(`keep ${EXCHANGE} --once --at-least 2`);
    await cli(`sweep ${EXCHANGE}`);
    expect(vi.mocked(sdk.sweepAll).mock.calls.map(([, , , o]) => o!.atLeast)).toEqual([100_000n, 20_000_000n, 1n]);
  });

  it('prints one JSON object per line', async () => {
    const { json } = await cli(`keep ${EXCHANGE} --once --json`);
    expect(json()).toEqual([{ ok: true, storage: { ok: true, hash: '' }, renewals: [], missingXlm: '0', deliveries: [] }]);
  });
});

describe('recover', () => {
  it('says what to do when it cannot work yet', async () => {
    vi.mocked(sdk.recover).mockResolvedValueOnce(failed('low_reserve')).mockResolvedValueOnce(failed('tx_bad_min_seq_age_or_gap'));
    vi.mocked(sdk.missingReserve).mockResolvedValue(20_000_000n);
    vi.mocked(sdk.recoveryOpensAt).mockResolvedValue(5_000);
    expect(await cli(`recover ${EXCHANGE}`)).toMatchObject({ code: 1, out: expect.stringContaining(`Send 2 XLM to ${EXCHANGE}`) });
    expect(await cli(`recover ${EXCHANGE}`)).toMatchObject({ code: 1, out: expect.stringContaining('from ledger 5000 on') });
  });
});

describe('send', () => {
  const order = `send --to ${EXCHANGE} --from ${WALLET} --amount 5 --memo 42`;
  const steps = (...list: { state: sdk.CourierState; receipt?: sdk.Receipt }[]) => {
    for (const step of list) vi.mocked(sdk.advance).mockResolvedValueOnce(step);
  };
  beforeEach(() => {
    vi.mocked(sdk.checkDestination).mockResolvedValue([]);
    vi.mocked(sdk.openCourier).mockResolvedValue({ courier, receipt: ok } as Awaited<ReturnType<typeof sdk.openCourier>>);
  });

  it('is done when the exchange has the money', async () => {
    steps({ state: 'waiting for the money' }, { state: 'waiting for the money' }, { state: 'delivered', receipt: ok });
    account.mockResolvedValue(undefined);
    const { code, out } = await cli(order);
    expect(code).toBe(0);
    expect(out.match(/Waiting for the money/g)).toHaveLength(1);
    expect(out).toContain(`5 USDC to ${EXCHANGE}`);
  });

  it('does not blame the exchange when the payer ran out of XLM', async () => {
    const poor = { state: 'waiting to leave' as const, receipt: failed('tx_insufficient_balance') };
    steps(poor, poor, { state: 'delivered', receipt: ok });
    const { code, out } = await cli(order);
    expect(code).toBe(0);
    expect(out.match(/the payer has too little XLM/g)).toHaveLength(1);
    expect(out).toContain('the money has not moved');
    expect(out).not.toContain('could not take it');
  });

  it('fails when the money came back, whoever brought it back', async () => {
    steps({ state: 'not delivered', receipt: failed('payment_no_trust', { ledger: 9 }) }, { state: 'gone' });
    vi.mocked(sdk.courierOutcome).mockResolvedValue('returned');
    const { code, out } = await cli(order);
    expect(code).toBe(1);
    expect(out).toContain('The exchange could not take it');
    expect(out).toContain(`The money went back to ${WALLET}.`);
  });

  it('succeeds when a stranger pressed the last button', async () => {
    steps({ state: 'gone' });
    vi.mocked(sdk.courierOutcome).mockResolvedValue('delivered');
    expect(await cli(order)).toMatchObject({ code: 0, out: expect.stringContaining('The exchange was paid.') });
  });

  it('stops when the refund can no longer work', async () => {
    steps({ state: 'stuck', receipt: failed('refund_used_up') });
    expect(await cli(order)).toMatchObject({ code: 1, out: expect.stringContaining('can no longer work') });
  });

  it('survives servers that do not answer for a while', async () => {
    for (let i = 0; i < 19; i++) vi.mocked(sdk.advance).mockRejectedValueOnce(new Error('fetch failed'));
    steps({ state: 'delivered', receipt: ok });
    expect((await cli(order)).code).toBe(0);
    vi.mocked(sdk.advance).mockRejectedValue(new Error('fetch failed'));
    expect(await cli(order)).toMatchObject({ code: 1, err: 'fetch failed\n' });
  });

  it('tells a program where to pay and what became of it, line by line', async () => {
    steps({ state: 'delivered', receipt: ok });
    account.mockResolvedValue(undefined);
    const { json } = await cli(`${order} --json`);
    const [opened, delivered, end] = json();
    expect(opened).toMatchObject({ state: 'opened', address: courier.input.address, pay: { from: WALLET, amount: '5' } });
    expect(sdk.hashOf(sdk.courierFromJson(net, readFileSync(opened.file, 'utf8')).refund)).toBe(sdk.hashOf(courier.refund));
    expect(delivered).toEqual({ state: 'delivered', receipt: ok });
    expect(end).toEqual({ done: true, outcome: 'delivered', address: courier.input.address, leftBehind: false });
  });
});
