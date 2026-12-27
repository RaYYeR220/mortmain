import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Account, Address, FeeBumpTransaction, Keypair, SorobanDataBuilder, nativeToScVal, rpc, xdr } from '@stellar/stellar-sdk';
import { Client } from '../src/client.js';
import { TESTNET } from '../src/network.js';
import { buildArmTx, deriveChain } from '../src/derive.js';
import { armFee, codeKey, instanceKey, planKey } from '../src/resources.js';
import { ADDRESS, FORWARDER, USDC_ID, WALLET, WASM, samplePlan } from './fixtures.js';

const NOW = 1_000;
/** Far enough away for a renewal to run undisturbed. */
const LATER = NOW + 720;
const net = { ...TESTNET, forwarder: FORWARDER, wasmHash: WASM };
const forwarder = instanceKey(FORWARDER);
const code = codeKey(WASM);
const token = instanceKey(USDC_ID);
const record = planKey(FORWARDER, ADDRESS);

/** Asks for contracts to be woken on a ledger that holds `stored`, and returns what was paid for. */
async function woken(stored: [xdr.LedgerKey, number][], lasting?: number): Promise<string[]> {
  const client = new Client(net);
  const restored: string[] = [];
  Object.assign(client, {
    rpc: {
      getLedgerEntries: async (...keys: xdr.LedgerKey[]) => ({
        latestLedger: NOW,
        entries: stored
          .filter(([key]) => keys.some((k) => k.toXdr('base64') === key.toXdr('base64')))
          .map(([key, liveUntilLedgerSeq]) => ({ key, liveUntilLedgerSeq })),
      }),
    },
    prepareAndSubmit: async (_: Keypair, __: unknown, o: { data: xdr.SorobanTransactionData }) => {
      const { readOnly, readWrite } = o.data.resources.footprint;
      const paid = [...readWrite, ...readOnly].map((k) => k.toXdr('base64'));
      restored.push(...paid);
      for (const entry of stored) if (paid.includes(entry[0].toXdr('base64'))) entry[1] = LATER;
      return { ok: true, hash: '' };
    },
  });
  await client.wakeContracts([USDC_ID], Keypair.random(), { address: ADDRESS, ...(lasting && { lasting }) });
  return restored;
}
const ids = (...keys: xdr.LedgerKey[]) => keys.map((k) => k.toXdr('base64'));

describe('latest', () => {
  /** What the client says when Horizon answers like this and the RPC server knows of a raised reserve. */
  const latest = async (horizon: () => Promise<Response>) => {
    vi.stubGlobal('fetch', horizon);
    const client = new Client(net);
    const getLatestLedger = vi.fn(async () => ({ sequence: NOW, headerXdr: { baseReserve: 9_000_000 } }));
    Object.assign(client, { rpc: { getHealth: async () => ({ latestLedger: NOW }), getLatestLedger } });
    try {
      return { ...await client.latest(), heavyCalls: getLatestLedger.mock.calls.length };
    } finally {
      vi.unstubAllGlobals();
    }
  };
  const ledger = (sequence: number) => async () =>
    Response.json({ _embedded: { records: [{ sequence, base_reserve_in_stroops: 5_000_000 }] } });

  it('does not download a whole ledger to learn two numbers', async () => {
    expect(await latest(ledger(NOW - 1))).toEqual({ ledger: NOW, baseReserve: 5_000_000n, heavyCalls: 0 });
  });

  it.each([
    ['is gone', async () => { throw new TypeError('fetch failed'); }],
    ['answers with an error', async () => Response.json({ status: 503 }, { status: 503 })],
    ['stopped in the past', ledger(NOW - 101)],
  ])('asks the RPC server when Horizon %s', async (_, horizon) => {
    expect(await latest(horizon)).toEqual({ ledger: NOW, baseReserve: 9_000_000n, heavyCalls: 1 });
  });
});

describe('wakeContracts', () => {
  it('spends nothing while everything is live', async () => {
    expect(await woken([[forwarder, LATER], [code, LATER], [token, LATER], [record, LATER]])).toEqual([]);
  });

  it('restores an archived token, forwarder or record before a renewal is used up on it', async () => {
    expect(await woken([[forwarder, LATER], [code, LATER], [token, NOW - 1], [record, LATER]])).toEqual(ids(token));
    expect(await woken([[forwarder, LATER], [code, NOW - 1], [token, LATER], [record, NOW - 1]])).toEqual(ids(code, record));
  });

  it('extends what is live now but could be archived while the renewals run', async () => {
    expect(await woken([[forwarder, LATER], [code, NOW], [token, LATER - 1], [record, LATER]])).toEqual(ids(code, token));
  });

  it('extends what would be archived too early', async () => {
    const soon: [xdr.LedgerKey, number][] = [[forwarder, NOW + 999], [code, NOW + 1_000], [token, NOW + 5_000], [record, NOW + 5_000]];
    expect(await woken(soon)).toEqual([]);
    expect(await woken(soon, 1_000)).toEqual(ids(forwarder));
  });

  it('treats a contract the server does not know as archived, but a missing record as new', async () => {
    expect(await woken([[code, LATER], [token, LATER]])).toEqual(ids(forwarder));
  });
});

describe('extendStorage', () => {
  /** What the keeper pays for when every entry lives `left` more ledgers and the network allows `limit`. */
  async function kept(left: number, limit: number) {
    const client = new Client(net);
    const paid: { extendTo: number; entries: number }[] = [];
    Object.assign(client, {
      boundPlan: async () => ({ plan: samplePlan(), liveUntil: NOW + left }),
      longestLife: async () => limit,
      rpc: {
        getLedgerEntries: async (...keys: xdr.LedgerKey[]) => ({
          latestLedger: NOW,
          entries: keys.map((key) => ({ key, liveUntilLedgerSeq: NOW + left })),
        }),
      },
      prepareAndSubmit: async (_: Keypair, op: xdr.Operation, o: { data: xdr.SorobanTransactionData }) => {
        const { extendTo } = (op.body as xdr.OperationBodyExtendFootprintTtl).extendFootprintTtlOp;
        paid.push({ extendTo, entries: o.data.resources.footprint.readOnly.length });
        return { ok: true, hash: '' };
      },
    });
    await client.extendStorage(ADDRESS, Keypair.random());
    return paid;
  }

  it('tops everything up to 173 days, once a month is gone', async () => {
    const month = 518_400;
    expect(await kept(3_000_000 - month, 3_110_399)).toEqual([]);
    expect(await kept(3_000_000 - month - 1, 3_110_399)).toEqual([{ extendTo: 3_000_000, entries: 5 }]);
  });

  it('does as much as the network allows if its limit was lowered, and does not pay every minute', async () => {
    expect(await kept(400_000, 1_054_079)).toEqual([{ extendTo: 1_054_079, entries: 5 }]);
    expect(await kept(1_054_000, 1_054_079)).toEqual([]);
  });
});

describe('rehearse', () => {
  const plan = samplePlan();
  const tx = buildArmTx(
    { passphrase: net.passphrase, forwarder: FORWARDER, wasmHash: WASM, address: ADDRESS, plan },
    { sequence: plan.base + 2n, opensAt: plan.start, until: plan.start + plan.life },
  );
  const own = (tx.toEnvelope() as xdr.TransactionEnvelopeTx).v1.tx.ext as xdr.TransactionExtSorobanData;
  const { footprint, instructions, diskReadBytes, writeBytes } = own.sorobanData.resources;

  async function rehearsed(
    o: { fee?: number; instructions?: number; read?: number; write?: number; more?: xdr.LedgerKey; writes?: xdr.LedgerKey; archived?: boolean },
  ) {
    const client = new Client(net);
    const data = new SorobanDataBuilder()
      .setFootprint([...footprint.readOnly, ...(o.more ? [o.more] : [])], [...footprint.readWrite, ...(o.writes ? [o.writes] : [])])
      .setResources(o.instructions ?? 1_000, o.read ?? 0, o.write ?? 0);
    const { resources, resourceFee } = data.build();
    const ext = xdr.SorobanTransactionDataExt.resourceExt(new xdr.SorobanResourcesExtV0({ archivedSorobanEntries: o.archived ? [0] : [] }));
    const answer = {
      transactionData: new SorobanDataBuilder(new xdr.SorobanTransactionData({ ext, resources, resourceFee })),
      minResourceFee: String(o.fee ?? 1_000),
      result: { auth: [] },
    };
    Object.assign(client, { rpc: { simulateTransaction: async () => answer } });
    return client.rehearse(tx);
  }

  it('lets a renewal through that fits the limits it was born with', async () => {
    expect(await rehearsed({})).toBeUndefined();
    expect(await rehearsed({ fee: armFee(2), instructions, read: diskReadBytes, write: writeBytes })).toBeUndefined();
  });

  it('stops one that would fail and be used up', async () => {
    expect(await rehearsed({ fee: armFee(2) + 1 })).toBe('over_fixed_limits');
    expect(await rehearsed({ instructions: instructions + 1 })).toBe('over_fixed_limits');
    expect(await rehearsed({ read: diskReadBytes + 1 })).toBe('over_fixed_limits');
    expect(await rehearsed({ write: writeBytes + 1 })).toBe('over_fixed_limits');
    expect(await rehearsed({ more: instanceKey(WALLET) })).toBe('over_fixed_limits');
    expect(await rehearsed({ writes: footprint.readOnly[0]! })).toBe('over_fixed_limits');
    expect(await rehearsed({ archived: true })).toBe('entry_archived');
  });
});

describe('sponsor', () => {
  it('offers the fee that was fixed at birth plus a little, and no multiple of it', async () => {
    const chain = deriveChain({ ...net, address: ADDRESS, plan: samplePlan({ links: 2 }) });
    const client = new Client(net);
    const fees: string[] = [];
    Object.assign(client, { submit: async (tx: FeeBumpTransaction) => (fees.push(tx.fee), { ok: true, hash: '' }) });
    const { armTx, signerTx } = chain.links[1]!;
    for (const tx of [armTx, signerTx!]) await client.sponsor(tx, Keypair.random());
    expect(fees.map(Number)).toEqual([armFee(2) + 20_000, 10_000 * (signerTx!.operations.length + 1)]);
  });
});

describe('relay', () => {
  const entry = (credentials: xdr.SorobanCredentials) => new xdr.SorobanAuthorizationEntry({
    credentials,
    rootInvocation: new xdr.SorobanAuthorizedInvocation({
      function: xdr.SorobanAuthorizedFunction.sorobanAuthorizedFunctionTypeContractFn(call),
      subInvocations: [],
    }),
  });
  const call = new xdr.InvokeContractArgs({ contractAddress: new Address(USDC_ID).toScAddress(), functionName: 'transfer', args: [] });
  const func = xdr.HostFunction.hostFunctionTypeInvokeContract(call);
  const payers = entry(xdr.SorobanCredentials.sorobanCredentialsSourceAccount());
  const wallets = entry(xdr.SorobanCredentials.sorobanCredentialsAddress(new xdr.SorobanAddressCredentials({
    address: new Address(WALLET).toScAddress(), nonce: 1n, signatureExpirationLedger: LATER, signature: xdr.ScVal.scvVoid(),
  })));

  /** Relays a call with the signatures it came with, on a network that says whose it needs. */
  async function relayed(given: xdr.SorobanAuthorizationEntry[], needed: xdr.SorobanAuthorizationEntry[]) {
    const client = new Client(net);
    const payer = Keypair.random();
    let sent = 0;
    Object.assign(client, {
      rpc: {
        getAccount: async () => new Account(payer.publicKey(), '1'),
        simulateTransaction: async () => ({
          _parsed: true, latestLedger: NOW, events: [], minResourceFee: '100', transactionData: new SorobanDataBuilder(),
          result: { auth: needed, retval: xdr.ScVal.scvVoid() },
        }),
      },
      submit: async () => (sent++, { ok: true, hash: 'sent' }),
    });
    const { code } = await client.relay(payer, func, given);
    return { code, sent };
  }

  it('sends what the wallet signed', async () => {
    expect(await relayed([wallets], [wallets])).toEqual({ code: undefined, sent: 1 });
  });

  it('never lets the payer sign for more than the fee', async () => {
    const refused = { code: 'asks_for_a_signature', sent: 0 };
    expect(await relayed([payers], [payers])).toEqual(refused);
    expect(await relayed([wallets, payers], [])).toEqual(refused);
    expect(await relayed([], [payers])).toEqual(refused);
    expect(await relayed([], [wallets])).toEqual(refused);
  });
});

describe('submit', () => {
  const tx = { hash: () => new Uint8Array(32) } as never;
  const { SUCCESS, NOT_FOUND } = rpc.Api.GetTransactionStatus;
  const lost = new TypeError('fetch failed');
  beforeEach(() => void vi.useFakeTimers());
  afterEach(() => void vi.useRealTimers());

  /** Plays back what the server says; the last answer repeats. */
  async function submitted(sends: unknown[], polls: unknown[]) {
    const next = (list: unknown[]) => async () => {
      const answer = list.length > 1 ? list.shift() : list[0];
      if (answer instanceof Error) throw answer;
      return answer;
    };
    const client = new Client(net);
    Object.assign(client, { rpc: { sendTransaction: next(sends), getTransaction: next(polls) } });
    const receipt = client.submit(tx);
    await vi.runAllTimersAsync();
    return receipt;
  }
  const pending = { status: 'PENDING' };
  const landed = { status: SUCCESS, ledger: 7 };

  it('survives answers that got lost on the way', async () => {
    expect(await submitted([lost, pending], [landed])).toMatchObject({ ok: true, ledger: 7 });
    expect(await submitted([pending], [lost, { status: NOT_FOUND }, landed])).toMatchObject({ ok: true, ledger: 7 });
  });

  it('does not take a refusal for the truth if the first attempt may have got in', async () => {
    expect(await submitted([lost, { status: 'ERROR' }], [landed])).toMatchObject({ ok: true });
    expect(await submitted([lost, { status: 'ERROR' }], [{ status: NOT_FOUND }])).toMatchObject({ ok: false, code: 'rejected' });
  });

  it('says so when there is no answer at all', async () => {
    expect(await submitted([lost], [lost])).toMatchObject({ ok: false, code: 'timed_out' });
    expect(await submitted([{ status: 'TRY_AGAIN_LATER' }], [landed])).toMatchObject({ ok: false, code: 'network_busy' });
    expect(await submitted([{ status: 'ERROR' }], [landed])).toMatchObject({ ok: false, code: 'rejected' });
  });
});

describe('sweep', () => {
  /** A delivery of 25 that would cost this much. */
  async function swept(o: { fee: number; archived?: boolean; dryRun?: boolean }) {
    const client = new Client(net);
    const { resources, resourceFee } = new SorobanDataBuilder().build();
    const ext = xdr.SorobanTransactionDataExt.resourceExt(new xdr.SorobanResourcesExtV0({ archivedSorobanEntries: o.archived ? [0] : [] }));
    let submitted = 0;
    Object.assign(client, {
      submit: async () => (submitted++, { ok: true, hash: 'sent' }),
      rpc: {
        getAccount: async (id: string) => new Account(id, '1'),
        simulateTransaction: async () => ({
          _parsed: true,
          latestLedger: NOW,
          transactionData: new SorobanDataBuilder(new xdr.SorobanTransactionData({ ext, resources, resourceFee })),
          minResourceFee: String(o.fee),
          result: { auth: [], retval: nativeToScVal(250_000_000n, { type: 'i128' }) },
        }),
      },
    });
    const { code, returnValue } = await client.sweep(ADDRESS, USDC_ID, Keypair.random(), { dryRun: o.dryRun ?? false });
    return { code, returnValue, submitted };
  }

  it('says what it would deliver without sending anything', async () => {
    expect(await swept({ fee: 100_000, dryRun: true })).toEqual({ code: undefined, returnValue: 250_000_000n, submitted: 0 });
    expect((await swept({ fee: 100_000 })).submitted).toBe(1);
  });

  it('does not let a stranger pay for bringing the forwarder back by surprise', async () => {
    expect(await swept({ fee: 135_000_000, archived: true })).toMatchObject({ code: 'storage_expired', submitted: 0 });
    expect(await swept({ fee: 135_000_000 })).toMatchObject({ code: 'costs_too_much', submitted: 0 });
  });
});
