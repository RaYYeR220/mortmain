import { describe, expect, it } from 'vitest';
import { Keypair, type Transaction } from '@stellar/stellar-sdk';
import { renew, sweepAll } from '../src/address.js';
import type { AccountView, Client } from '../src/client.js';
import { deriveChain } from '../src/derive.js';
import { TESTNET } from '../src/network.js';
import { ADDRESS, FORWARDER, USDC_ID, WASM, XLM_ID, samplePlan } from './fixtures.js';

const net = { ...TESTNET, forwarder: FORWARDER, wasmHash: WASM };
const plan = samplePlan({ start: 1_000, every: 10, life: 25, links: 4 });
const chain = deriveChain({ ...net, address: ADDRESS, plan });
const payer = Keypair.random();

/** A network on which link 1 is due. */
function network(o: { xlm?: bigint; baseReserve?: bigint; problem?: string } = {}) {
  const sent: Transaction[] = [];
  const left: bigint[] = [];
  const account = { sequence: plan.base + 2n, xlm: o.xlm ?? plan.floor, subentries: 2 } as AccountView;
  const client = {
    net,
    account: async () => account,
    latest: async () => ({ ledger: 1_010, baseReserve: o.baseReserve ?? 5_000_000n }),
    wakeContracts: async () => ({ ok: true, hash: '' }),
    rehearse: async () => o.problem,
    sponsor: async (tx: Transaction) => (sent.push(tx), { ok: true, hash: 'sent' }),
    sweep: async (_: string, token: string, __: Keypair, leave: bigint) => {
      left.push(leave);
      return token === USDC_ID ? { ok: true, hash: 'swept' } : { ok: false, hash: '', code: 'nothing_to_sweep' };
    },
  };
  return { client: client as unknown as Client, sent, left };
}

describe('renew', () => {
  it('unlocks the link, then renews', async () => {
    const { client, sent } = network();
    const done = await renew(client, chain, payer);
    expect(sent).toEqual([chain.links[1]!.signerTx, chain.links[1]!.armTx]);
    expect(done.map((d) => d.receipt.ok)).toEqual([true, true]);
  });

  it('submits nothing, not even the unlocking, when the renewal could not work', async () => {
    const { client, sent } = network({ problem: 'over_fixed_limits' });
    const done = await renew(client, chain, payer);
    expect(sent).toEqual([]);
    expect(done).toEqual([{ step: expect.objectContaining({ kind: 'arm', link: 1 }), receipt: { ok: false, hash: '', code: 'over_fixed_limits' } }]);
  });

  it('refuses while the address holds less than a renewal needs, which would end its chain', async () => {
    const poor = network({ baseReserve: 10_000_000n, xlm: 49_999_999n });
    expect((await renew(poor.client, chain, payer))[0]!.receipt.code).toBe('low_reserve');
    expect(poor.sent).toEqual([]);
    const enough = network({ baseReserve: 10_000_000n, xlm: 50_000_000n });
    await renew(enough.client, chain, payer);
    expect(enough.sent).toHaveLength(2);
  });
});

describe('sweepAll', () => {
  it('leaves what the next renewal needs at the reserve of the day', async () => {
    const today = network();
    expect((await sweepAll(today.client, chain, payer)).map((d) => d.step)).toEqual([USDC_ID]);
    // Four entries: the account itself counts twice, plus a trustline and a signer.
    expect(today.left).toEqual([0n, 26_666_667n]);
    expect(plan.tokens).toEqual([USDC_ID, XLM_ID]);
    const doubled = network({ baseReserve: 10_000_000n });
    await sweepAll(doubled.client, chain, payer);
    expect(doubled.left).toEqual([0n, 53_333_334n]);
  });
});
