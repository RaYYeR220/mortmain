import { describe, expect, it } from 'vitest';
import { Account, Asset, Keypair, MuxedAccount, type Operation, type Transaction } from '@stellar/stellar-sdk';
import {
  COURIER_WINDOW,
  CourierError,
  advance,
  buildCourierBirth,
  checkCourier,
  courierFromJson,
  courierOutcome,
  courierToJson,
  deliver,
  deriveCourier,
  randomSalt,
  type CourierInput,
} from '../src/courier.js';
import type { Client } from '../src/client.js';
import { hashOf } from '../src/derive.js';
import { TESTNET } from '../src/network.js';
import { PlanError, validatePlan } from '../src/plan.js';
import { ADDRESS, FORWARDER, RECOVERY, USDC, WALLET, WASM } from './fixtures.js';

const net = { ...TESTNET, forwarder: FORWARDER, wasmHash: WASM };
const EXCHANGE = USDC.issuer!;
const input = (change: Partial<CourierInput> = {}): CourierInput => ({
  net,
  funder: RECOVERY,
  address: ADDRESS,
  wallet: WALLET,
  exchange: EXCHANGE,
  memo: { type: 'text', value: '1048576' },
  asset: USDC,
  amount: 250_000_000n,
  start: 6_000_000,
  salt: 42n,
  ...change,
});
const types = (tx: { operations: { type: string }[] }) => tx.operations.map((op) => op.type);
const all = (i: CourierInput) => {
  const { deliver, payOnly, refund, close } = deriveCourier(i);
  return [deliver, payOnly, refund, ...(close ? [close] : [])].map(hashOf);
};

describe('deriveCourier', () => {
  it('is the same for the same input', () => {
    expect(all(input())).toEqual(all(input()));
    expect(new Set(all(input())).size).toBe(4);
  });

  it('commits to amount, memo, exchange, wallet and salt', () => {
    const [deliver, payOnly, refund] = all(input());
    for (const change of [
      { amount: 250_000_001n },
      { memo: { type: 'text', value: '1048577' } as const },
      { memo: { type: 'id', value: '1048576' } as const },
      { exchange: ADDRESS },
      { salt: 43n },
    ]) {
      const other = all(input(change));
      expect(other[0]).not.toBe(deliver);
      expect(other[1]).not.toBe(payOnly);
    }
    expect(all(input({ wallet: USDC.contractId(net.passphrase) }))[2]).not.toBe(refund);
  });

  it('pays, closes and deletes itself in one transaction that costs the courier nothing', () => {
    const c = deriveCourier(input());
    expect(types(c.deliver)).toEqual(['payment', 'changeTrust', 'accountMerge']);
    expect(types(c.payOnly)).toEqual(['payment']);
    expect(types(c.close!)).toEqual(['changeTrust', 'accountMerge']);
    expect((c.deliver.operations[2] as Operation.AccountMerge).destination).toBe(RECOVERY);
    expect(c.deliver.operations[0]).toMatchObject({ destination: EXCHANGE, amount: '25.0000000' });
    expect(new TextDecoder().decode(c.deliver.memo.value as Uint8Array)).toBe('1048576');
    expect([c.deliver, c.payOnly, c.close!].map((tx) => tx.fee)).toEqual(['0', '0', '0']);
  });

  it('can only be deleted once its sequence number is in the past', () => {
    const c = deriveCourier(input());
    for (const tx of [c.deliver, c.close!]) {
      expect(BigInt(tx.sequence)).toBeLessThan(BigInt(tx.ledgerBounds!.minLedger) << 32n);
    }
    expect(BigInt(c.plan.base) >> 32n).toBe(BigInt(6_000_000 + COURIER_WINDOW));
  });

  it('sends undelivered money back to the wallet and nowhere else', () => {
    const { plan, refund, deliver, payOnly } = deriveCourier(input());
    expect(plan.to).toBe(WALLET);
    expect(() => validatePlan(plan, FORWARDER)).not.toThrow();
    expect(BigInt(refund.sequence)).toBeGreaterThan(BigInt(payOnly.sequence));
    expect(BigInt(payOnly.sequence)).toBeGreaterThan(BigInt(deliver.sequence));
  });

  it('cannot be closed before the refund has run, which would lock the money in', () => {
    const { close, refund } = deriveCourier(input({ closeAfter: 1 }));
    expect(close!.minAccountSequence).toBe(refund.sequence);
    const { deliver, payOnly } = deriveCourier(input());
    for (const tx of [deliver, payOnly, refund]) expect(tx.minAccountSequence).toBe('42');
  });

  it('never lets the funder close an XLM courier, which could still hold money', () => {
    const c = deriveCourier(input({ asset: Asset.native() }));
    expect(c.close).toBeUndefined();
    expect(types(c.deliver)).toEqual(['payment', 'accountMerge']);
    expect(c.plan.floor).toBe(25_000_000n);
  });

  it('accepts a salt larger than the sequence number', () => {
    expect(() => deriveCourier(input({ start: 10, salt: (1n << 53n) - 1n }))).not.toThrow();
  });
});

describe('buildCourierBirth', () => {
  it('trusts exactly the four transactions and kills the key', () => {
    const c = deriveCourier(input());
    const tx = buildCourierBirth(c, new Account(RECOVERY, '5'));
    expect(types(tx)).toEqual(['createAccount', 'changeTrust', 'bumpSequence', ...Array(5).fill('setOptions')]);
    expect(tx.operations.at(-1)).toMatchObject({ masterWeight: 0 });
    expect(tx.ledgerBounds!.maxLedger).toBe(6_000_006);
  });
});

describe('bad input', () => {
  const muxed = new MuxedAccount(new Account(EXCHANGE, '0'), '7').accountId();
  const cases: [string, Partial<CourierInput>][] = [
    ['exchange_is_contract', { exchange: WALLET }],
    ['exchange_malformed', { exchange: `${EXCHANGE.slice(0, -1)}B` }],
    ['memo_too_long', { memo: { type: 'text', value: 'é'.repeat(15) } }],
    ['memo_not_a_number', { memo: { type: 'id', value: '12a' } }],
    ['memo_not_a_number', { memo: { type: 'id', value: String(1n << 64n) } }],
    ['memo_with_muxed', { exchange: muxed }],
    ['amount_not_positive', { amount: 0n }],
    ['schedule_invalid', { refundAfter: COURIER_WINDOW + 1 }],
    ['schedule_invalid', { refundAfter: 518_401 }],
    ['schedule_invalid', { closeAfter: 0 }],
    ['schedule_invalid', { closeAfter: Number.NaN }],
    ['schedule_invalid', { start: 1.5 }],
  ];
  it.each(cases)('%s', (code, change) => {
    const error = (() => { try { deriveCourier(input(change)); } catch (e) { return e; } return undefined; })();
    expect(error).toBeInstanceOf(CourierError);
    expect((error as CourierError).code).toBe(code);
  });

  it('takes an M-address without a memo', () => {
    const { memo: _, ...rest } = input({ exchange: muxed });
    expect(deriveCourier(rest).deliver.operations[0]).toMatchObject({ destination: muxed });
  });

  it('refuses a classic wallet', () => {
    expect(() => deriveCourier(input({ wallet: ADDRESS }))).toThrow(PlanError);
  });
});

describe('randomSalt', () => {
  it('fits 53 bits and does not repeat', () => {
    const salts = Array.from({ length: 200 }, randomSalt);
    expect(salts.every((s) => s >= 0n && s < 1n << 53n)).toBe(true);
    expect(new Set(salts).size).toBe(200);
  });
});

describe('deliver', () => {
  const xlm = deriveCourier(input({ asset: Asset.native() }));
  const { amount } = xlm.input;
  const { floor } = xlm.plan;

  async function sent(held: bigint) {
    const used: Transaction[] = [];
    const client = {
      balance: async () => held,
      sponsor: async (tx: Transaction) => (used.push(tx), { ok: true, hash: '' }),
    };
    await deliver(client as unknown as Client, xlm, Keypair.random());
    return used;
  }

  it('closes an XLM courier even if somebody added dust, or its reserve would be lost', async () => {
    expect(await sent(amount + floor)).toEqual([xlm.deliver]);
    expect(await sent(amount + floor + 1n)).toEqual([xlm.deliver]);
    expect(await sent(amount + 2n * floor)).toEqual([xlm.deliver]);
  });

  it('keeps a large excess for the wallet instead of merging it into the funder', async () => {
    expect(await sent(amount + 2n * floor + 1n)).toEqual([xlm.payOnly]);
  });
});

describe('checkCourier', () => {
  const courier = deriveCourier(input({ refundAfter: 720 }));
  const healthy = { tokenDeployed: true, storedUntil: Infinity, refundProblem: undefined as string | undefined };
  const answer = async (ledger: number, change: Partial<typeof healthy> = {}) => {
    const { tokenDeployed, storedUntil, refundProblem } = { ...healthy, ...change };
    const client = {
      account: async () => ({ masterWeight: 1, thresholds: [1, 1, 1], signers: [] }),
      latestLedger: async () => ledger,
      areStellarAssets: async () => tokenDeployed,
      contractsLiveUntil: async () => storedUntil,
      rehearse: async () => refundProblem,
    };
    const online = globalThis.fetch;
    globalThis.fetch = async () => new Response('{"_embedded":{"records":[]}}');
    try {
      return (await checkCourier(client as unknown as Client, courier)).detail;
    } finally {
      globalThis.fetch = online;
    }
  };

  it('refuses a courier that would hold the money for a long time first', async () => {
    const { start } = courier.input;
    expect(await answer(start - 7)).toMatch(/too far in the future/);
    expect(await answer(start - 6)).not.toMatch(/too far in the future/);
  });

  it('refuses a courier whose refund cannot work', async () => {
    const { start } = courier.input;
    expect(await answer(start, { tokenDeployed: false })).toMatch(/no contract/);
    // An address that was armed before, deleted and born again stays bound to its first plan.
    expect(await answer(start, { refundProblem: 'plan_mismatch' })).toMatch(/refund would fail.*plan_mismatch/);
    const week = 120_960;
    expect(await answer(start, { storedUntil: courier.refundOpensAt + week - 1 })).toMatch(/archived/);
    expect(await answer(start, { storedUntil: courier.refundOpensAt + week })).not.toMatch(/archived/);
  });
});

describe('a larger account reserve', () => {
  it('is paid for by couriers opened after it was raised, and survives saving', () => {
    const raised = deriveCourier(input({ baseReserve: 13_000_000n }));
    expect(raised.plan.floor).toBe(91_000_000n);
    expect(deriveCourier(input()).plan.floor).toBe(35_000_000n);
    expect(all(courierFromJson(net, courierToJson(raised)).input)).toEqual(all(raised.input));
    expect(() => courierFromJson({ ...net, name: 'mainnet' }, courierToJson(raised))).toThrow(/on testnet/);
  });
});

describe('advance', () => {
  const courier = deriveCourier(input());
  const xlm = deriveCourier(input({ asset: Asset.native() }));
  const { base } = courier.plan;
  const ok = { ok: true, hash: 'done', ledger: 9 };

  /** One step of a courier whose account has used `used` sequence numbers, or is gone. */
  async function step(
    ledger: number,
    o: { c?: typeof courier; used?: bigint; held?: bigint; answers?: object[]; swept?: object; bound?: boolean; baseReserve?: bigint } = {},
  ) {
    const { c = courier, used, held = c.input.amount, answers = [], swept = ok, bound = false, baseReserve = 5_000_000n } = o;
    const sent: string[] = [];
    const names = new Map([[c.deliver, 'deliver'], [c.payOnly, 'payOnly'], [c.refund, 'refund'], [c.close, 'close']]);
    const client = {
      net,
      account: async () => (used === undefined ? undefined : { sequence: base + used, subentries: 2 }),
      balance: async () => held,
      latestLedger: async () => ledger,
      latest: async () => ({ ledger, baseReserve }),
      boundPlan: async () => (bound ? {} : undefined),
      wakeContracts: async () => ({ ok: true, hash: '' }),
      rehearse: async () => undefined,
      sponsor: async (tx: Transaction) => (sent.push(names.get(tx)!), answers.shift() ?? ok),
      sweep: async (_: string, __: string, ___: Keypair, { leave }: { leave: bigint }) => (sent.push(`sweep but ${leave}`), swept),
    };
    const { state, receipt } = await advance(client as unknown as Client, c, Keypair.random());
    return { state, sent, code: receipt?.code };
  }
  const { opensAt, refundOpensAt, closeOpensAt } = courier;

  it('pays the exchange as soon as the money is there', async () => {
    expect(await step(opensAt, { used: 0n, held: 1n })).toMatchObject({ state: 'waiting for the money', sent: [] });
    expect(await step(opensAt - 1, { used: 0n })).toMatchObject({ state: 'waiting to leave', sent: [] });
    expect(await step(opensAt, { used: 0n })).toMatchObject({ state: 'delivered', sent: ['deliver'] });
  });

  it('tells a payment the exchange refused from one that was never submitted', async () => {
    const noTrust = { ok: false, hash: 'x', ledger: 9, code: 'payment_no_trust' };
    expect(await step(opensAt, { used: 0n, answers: [noTrust] })).toEqual({ state: 'not delivered', sent: ['deliver'], code: 'payment_no_trust' });
    const poor = { ok: false, hash: 'x', code: 'tx_insufficient_balance' };
    expect(await step(opensAt, { used: 0n, answers: [poor] })).toEqual({ state: 'waiting to leave', sent: ['deliver'], code: 'tx_insufficient_balance' });
  });

  it('returns what is left once the refund opens', async () => {
    expect(await step(refundOpensAt - 1, { used: 1n })).toMatchObject({ state: 'waiting to refund', sent: [] });
    expect(await step(refundOpensAt, { used: 1n })).toMatchObject({ state: 'refunded', sent: ['refund', 'sweep but 0'] });
    expect(await step(refundOpensAt, { used: 3n, bound: true })).toMatchObject({ state: 'refunded', sent: ['sweep but 0'] });
  });

  it('leaves the XLM on it that the network does not let go of', async () => {
    const refunding = { c: xlm, used: 3n, bound: true, held: 10n ** 9n };
    expect((await step(refundOpensAt, refunding)).sent).toEqual(['sweep but 20000000']);
    expect((await step(refundOpensAt, { ...refunding, baseReserve: 13_000_000n })).sent).toEqual(['sweep but 52000000']);
  });

  it('gives up when the only refund was used up or has run out', async () => {
    expect(await step(refundOpensAt, { used: 3n })).toEqual({ state: 'stuck', sent: [], code: 'refund_used_up' });
    const late = { ok: false, hash: '', code: 'allowance_error' };
    const ended = refundOpensAt + courier.plan.life;
    expect((await step(ended + 1, { used: 3n, bound: true, swept: late })).state).toBe('stuck');
    expect((await step(ended, { used: 3n, bound: true, swept: late })).state).toBe('waiting to refund');
    const busy = { ok: false, hash: '', code: 'network_busy' };
    expect((await step(refundOpensAt, { used: 1n, answers: [busy] })).state).toBe('waiting to refund');
  });

  it('frees the reserve at the end', async () => {
    expect((await step(closeOpensAt - 1, { used: 3n, held: 0n })).state).toBe('waiting to close');
    expect(await step(closeOpensAt, { used: 3n, held: 0n })).toMatchObject({ state: 'closed', sent: ['close'] });
    expect((await step(closeOpensAt, { c: xlm, used: 3n, held: xlm.plan.floor })).state).toBe('refunded');
  });

  it('does not call a courier delivered only because it is gone', async () => {
    expect(await step(closeOpensAt)).toEqual({ state: 'gone', sent: [], code: undefined });
  });
});

describe('courierOutcome', () => {
  const courier = deriveCourier(input());
  /** The outcome when the history server knows these transactions, by the hash each was born with. */
  const outcome = async (known: Record<string, boolean>, up = true) => {
    const online = globalThis.fetch;
    globalThis.fetch = async (url) => {
      const successful = known[String(url).split('/').at(-1)!];
      return up && successful !== undefined ? Response.json({ successful }) : new Response('', { status: up ? 404 : 503 });
    };
    try {
      return await courierOutcome({ net } as Client, courier);
    } finally {
      globalThis.fetch = online;
    }
  };
  const [paid, paidOnly, refunded] = [courier.deliver, courier.payOnly, courier.refund].map(hashOf) as [string, string, string];

  it('goes by what succeeded, not by what was tried', async () => {
    expect(await outcome({ [paid]: true })).toBe('delivered');
    expect(await outcome({ [paid]: false, [paidOnly]: true, [refunded]: true })).toBe('delivered');
    expect(await outcome({ [paid]: false, [refunded]: true })).toBe('returned');
    expect(await outcome({ [paid]: false })).toBe('unknown');
    expect(await outcome({ [paid]: true }, false)).toBe('unknown');
  });
});
