import { describe, expect, it } from 'vitest';
import { Account, Asset, Keypair, type Transaction } from '@stellar/stellar-sdk';
import {
  chainFromJson,
  chainToJson,
  missingReserve,
  openAddress,
  recover,
  recoveryOpensAt,
  renew,
  sweepAll,
} from '../src/address.js';
import type { AccountView, Client, Receipt } from '../src/client.js';
import { deriveChain, hashOf } from '../src/derive.js';
import { MAINNET, TESTNET } from '../src/network.js';
import { ADDRESS, FORWARDER, USDC, USDC_ID, WALLET, WASM, samplePlan } from './fixtures.js';

const net = { ...TESTNET, forwarder: FORWARDER, wasmHash: WASM };
const plan = samplePlan({ start: 1_000, every: 10, life: 25, links: 4 });
const chain = deriveChain({ ...net, address: ADDRESS, plan });
const payer = Keypair.random();

/** A network on which link 1 is due. */
function network(
  o: { xlm?: bigint; baseReserve?: bigint; problem?: string; used?: bigint; awake?: Receipt; held?: bigint; answers?: Receipt[] } = {},
) {
  const sent: Transaction[] = [];
  const left: bigint[] = [];
  const account = {
    sequence: plan.base + (o.used ?? 2n), xlm: o.xlm ?? plan.floor, subentries: 2,
    sponsoring: 0, sponsored: 0, sellingLiabilities: 0n, lastActive: 1_003,
  } as AccountView;
  const answer = (tx: Transaction) => (sent.push(tx), o.answers?.shift() ?? { ok: true, hash: 'sent', ledger: 1 });
  const client = {
    net,
    rpc: { getAccount: async (id: string) => new Account(id, '1') },
    account: async () => account,
    latest: async () => ({ ledger: 1_010, baseReserve: o.baseReserve ?? 5_000_000n }),
    requireContracts: async () => {},
    wakeContracts: async () => o.awake ?? { ok: true, hash: '' },
    rehearse: async () => o.problem,
    submit: async (tx: Transaction) => answer(tx),
    sponsor: async (tx: Transaction) => answer(tx),
    sweep: async (_: string, token: string, __: Keypair, { leave = 0n, dryRun = false }) => {
      if (token !== USDC_ID && !dryRun) left.push(leave);
      if (token !== USDC_ID) return { ok: false, hash: '', code: 'nothing_to_sweep' };
      return { ok: true, hash: dryRun ? '' : 'swept', returnValue: o.held ?? 1n };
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

  it('submits nothing when an archived contract could not be brought back', async () => {
    const { client, sent } = network({ awake: { ok: false, hash: '', code: 'tx_insufficient_balance' } });
    expect((await renew(client, chain, payer)).map((d) => d.receipt.code)).toEqual(['tx_insufficient_balance']);
    expect(sent).toEqual([]);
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

describe('missingReserve', () => {
  it('says what to send long before a renewal opens', async () => {
    const between = { used: 4n, baseReserve: 13_000_000n };
    expect(await renew(network(between).client, chain, payer)).toEqual([]);
    expect(await missingReserve(network(between).client, chain)).toBe(5_000_000n);
    expect(await missingReserve(network({ baseReserve: 12_000_000n }).client, chain)).toBe(0n);
  });
});

describe('sweepAll', () => {
  it('leaves what the next renewal needs at the reserve of the day', async () => {
    const today = network();
    expect((await sweepAll(today.client, chain, payer)).map((d) => d.step)).toEqual([USDC_ID]);
    // Four entries: the account itself counts twice, plus a trustline and a signer.
    expect(today.left).toEqual([26_666_667n]);
    const doubled = network({ baseReserve: 10_000_000n });
    await sweepAll(doubled.client, chain, payer);
    expect(doubled.left).toEqual([53_333_334n]);
  });

  it('leaves dust alone if asked to, and nothing else', async () => {
    const delivered = async (held: bigint) => (await sweepAll(network({ held }).client, chain, payer, { atLeast: 100_000n })).length;
    expect(await delivered(99_999n)).toBe(0);
    expect(await delivered(100_000n)).toBe(1);
  });
});

describe('recover', () => {
  const owner = Keypair.random();
  const withExit = deriveChain({ ...net, address: ADDRESS, plan: { ...plan, exit: { key: owner.publicKey(), gap: 100 } } });

  it('never uses the exit up on an address with too little XLM, which would lock it for good', async () => {
    const poor = network({ baseReserve: 10_000_000n, xlm: 59_999_999n });
    expect(await recover(poor.client, withExit, owner, payer)).toMatchObject({ ok: false, code: 'low_reserve' });
    expect(poor.sent).toEqual([]);
    const enough = network({ baseReserve: 10_000_000n, xlm: 60_000_000n });
    expect((await recover(enough.client, withExit, owner, payer)).ok).toBe(true);
    expect(enough.sent.map(hashOf)).toEqual([hashOf(withExit.exitTx!)]);
  });

  it('refuses another key before the network has to', async () => {
    await expect(recover(network().client, withExit, payer, payer)).rejects.toThrow(/recovery key .* is/);
    await expect(recover(network().client, chain, owner, payer)).rejects.toThrow(/no recovery key/);
  });

  it('knows when the key starts to work', async () => {
    expect(await recoveryOpensAt(network().client, withExit)).toBe(1_103);
    expect(await recoveryOpensAt(network().client, chain)).toBeUndefined();
  });
});

describe('openAddress', () => {
  const order = { to: WALLET, assets: [USDC], funder: payer, schedule: { every: 10, life: 25, links: 4 } };
  const refused = { ok: false, hash: '', code: 'tx_insufficient_balance' };

  it('spends nothing if the payer could not finish the job', async () => {
    // Kept back for the payer: 2 XLM. Needed: 6 on the address, 10 as an offer for the renewal, 0.2 for the rest.
    const poor = network({ xlm: 181_999_999n });
    await expect(openAddress(poor.client, order)).rejects.toThrow(/can spend 16.1999999 XLM and needs 16.2/);
    expect(poor.sent).toEqual([]);
    expect((await openAddress(network({ xlm: 182_000_000n }).client, order)).ok).toBe(true);
  });

  it('hands out the plan first, so that a first renewal that failed can be run later', async () => {
    const { client, sent } = network({ xlm: 10n ** 9n, answers: [{ ok: true, hash: 'born' }, refused] });
    let saved = '';
    const opened = await openAddress(client, {
      ...order,
      onPlanned: (planned) => {
        expect(sent).toEqual([]);
        saved = chainToJson(planned, net);
      },
    });
    expect(opened).toMatchObject({ ok: false, receipts: [{ step: 'born' }, { step: 'armed', receipt: refused }] });

    const later = chainFromJson(net, saved);
    expect(later.digest).toBe(opened.chain.digest);
    const { base } = later.input.plan;
    const online = network({ used: base - plan.base });
    Object.assign(online.client, { latest: async () => ({ ledger: 1_012, baseReserve: 5_000_000n }) });
    expect((await renew(online.client, later, payer)).map(({ step }) => [step.kind, step.link])).toEqual([['arm', 0]]);
  });

  it('does not renew what was never born', async () => {
    const { client, sent } = network({ xlm: 10n ** 9n, answers: [refused] });
    expect((await openAddress(client, order)).ok).toBe(false);
    expect(sent).toHaveLength(1);
  });

  it('plans with twice the reserve of the day', async () => {
    const { client } = network({ xlm: 10n ** 9n, baseReserve: 13_000_000n });
    expect((await openAddress(client, { ...order, assets: [Asset.native()] })).chain.input.plan.floor).toBe(130_000_000n);
  });

  it('does not mix up networks', () => {
    expect(() => chainFromJson(MAINNET, chainToJson(chain, net))).toThrow(/on testnet, not on mainnet/);
  });
});
