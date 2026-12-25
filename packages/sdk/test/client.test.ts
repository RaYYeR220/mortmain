import { describe, expect, it } from 'vitest';
import { Keypair, type xdr } from '@stellar/stellar-sdk';
import { Client } from '../src/client.js';
import { TESTNET } from '../src/network.js';
import { codeKey, instanceKey, planKey } from '../src/resources.js';
import { ADDRESS, FORWARDER, USDC_ID, WASM } from './fixtures.js';

const NOW = 1_000;
const net = { ...TESTNET, forwarder: FORWARDER, wasmHash: WASM };
const forwarder = instanceKey(FORWARDER);
const code = codeKey(WASM);
const token = instanceKey(USDC_ID);
const record = planKey(FORWARDER, ADDRESS);

/** Asks for contracts to be woken on a ledger that holds `stored`, and returns what was restored. */
async function woken(stored: [xdr.LedgerKey, number][]): Promise<string[]> {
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
      restored.push(...o.data.resources.footprint.readWrite.map((k) => k.toXdr('base64')));
      return { ok: true, hash: '' };
    },
  });
  await client.wakeContracts([USDC_ID], Keypair.random(), ADDRESS);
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

  it('treats a contract the server does not know as archived, but a missing record as new', async () => {
    expect(await woken([[code, NOW], [token, NOW]])).toEqual(ids(forwarder));
  });
});
