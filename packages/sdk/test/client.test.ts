import { describe, expect, it } from 'vitest';
import { Keypair, SorobanDataBuilder, xdr } from '@stellar/stellar-sdk';
import { Client } from '../src/client.js';
import { TESTNET } from '../src/network.js';
import { buildArmTx } from '../src/derive.js';
import { armFee, codeKey, instanceKey, planKey } from '../src/resources.js';
import { ADDRESS, FORWARDER, USDC_ID, WALLET, WASM, samplePlan } from './fixtures.js';

const NOW = 1_000;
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
      restored.push(...[...readWrite, ...readOnly].map((k) => k.toXdr('base64')));
      return { ok: true, hash: '' };
    },
  });
  await client.wakeContracts([USDC_ID], Keypair.random(), { address: ADDRESS, ...(lasting && { lasting }) });
  return restored;
}
const ids = (...keys: xdr.LedgerKey[]) => keys.map((k) => k.toXdr('base64'));

describe('wakeContracts', () => {
  it('spends nothing while everything is live', async () => {
    expect(await woken([[forwarder, NOW], [code, NOW], [token, NOW], [record, NOW]])).toEqual([]);
  });

  it('restores an archived token, forwarder or record before a renewal is used up on it', async () => {
    expect(await woken([[forwarder, NOW], [code, NOW], [token, NOW - 1], [record, NOW]])).toEqual(ids(token));
    expect(await woken([[forwarder, NOW], [code, NOW - 1], [token, NOW], [record, NOW - 1]])).toEqual(ids(code, record));
  });

  it('extends what would be archived too early', async () => {
    const soon: [xdr.LedgerKey, number][] = [[forwarder, NOW + 99], [code, NOW + 100], [token, NOW + 5_000], [record, NOW + 5_000]];
    expect(await woken(soon)).toEqual([]);
    expect(await woken(soon, 100)).toEqual(ids(forwarder));
  });

  it('treats a contract the server does not know as archived, but a missing record as new', async () => {
    expect(await woken([[code, NOW], [token, NOW]])).toEqual(ids(forwarder));
  });
});

describe('rehearse', () => {
  const plan = samplePlan();
  const tx = buildArmTx(
    { passphrase: net.passphrase, forwarder: FORWARDER, wasmHash: WASM, address: ADDRESS, plan },
    { sequence: plan.base + 2n, opensAt: plan.start, until: plan.start + plan.life },
  );
  const own = (tx.toEnvelope() as xdr.TransactionEnvelopeTx).v1.tx.ext as xdr.TransactionExtSorobanData;
  const { footprint, instructions } = own.sorobanData.resources;

  async function rehearsed(o: { fee?: number; instructions?: number; more?: xdr.LedgerKey; archived?: boolean }) {
    const client = new Client(net);
    const data = new SorobanDataBuilder()
      .setFootprint([...footprint.readOnly, ...(o.more ? [o.more] : [])], [...footprint.readWrite])
      .setResources(o.instructions ?? 1_000, 0, 0);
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
    expect(await rehearsed({ fee: armFee(2), instructions })).toBeUndefined();
  });

  it('stops one that would fail and be used up', async () => {
    expect(await rehearsed({ fee: armFee(2) + 1 })).toBe('over_fixed_limits');
    expect(await rehearsed({ instructions: instructions + 1 })).toBe('over_fixed_limits');
    expect(await rehearsed({ more: instanceKey(WALLET) })).toBe('over_fixed_limits');
    expect(await rehearsed({ archived: true })).toBe('entry_archived');
  });
});
