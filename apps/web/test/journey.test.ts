import { describe, expect, it, vi } from 'vitest';
import { Journey, explain, type Accounts, type Operations, type Order, type Store } from '../src/engine/journey.js';

const accounts: Accounts = { payer: 'P', exchange: 'E', refusingExchange: 'R', asset: 'USDC' };
const order: Order = { amount: '50000000', memo: '1048576', refuse: false };
const done = { ok: true, hash: 'aa', ledger: 7 };

function memory(text: string | null = null): Store & { text: string | null } {
  return { text, load() { return this.text; }, save(t) { this.text = t; } };
}

/** A network where everything works. Money arrives at the courier when the passkey pays. */
function network(changes: Partial<Operations> = {}) {
  let paid = false;
  const ops: Operations = {
    makeAccounts: vi.fn(async () => accounts),
    createWallet: vi.fn(async () => ({ address: 'CWALLET', receipt: done })),
    checkWallet: vi.fn(),
    openDeposit: vi.fn(async (_a, _w, onStep) => {
      for (const step of ['born', 'armed'] as const) onStep(step, done);
      return { ok: true, address: 'GDEPOSIT', deadKey: 'SDEAD' };
    }),
    withdraw: vi.fn(async () => done),
    deliver: vi.fn(async () => [done]),
    openCourier: vi.fn(async () => ({ address: 'GCOURIER', json: '{}', receipt: done })),
    payCourier: vi.fn(async () => { paid = true; return done; }),
    advanceCourier: vi.fn(async () => (paid ? { progress: 'delivered', receipt: done } as const : { progress: 'waiting for the money' } as const)),
    pause: vi.fn(async () => {}),
    ...changes,
  };
  return ops;
}

const steps = (j: Journey) => j.get().trip.log.map((e) => e.step);

async function withWallet(ops: Operations, store = memory()) {
  const journey = new Journey(ops, store);
  await journey.createWallet();
  return journey;
}

describe('the whole trip', () => {
  it('goes from a new wallet to the exchange and back, and writes every step down', async () => {
    const journey = await withWallet(network());
    await journey.openDeposit();
    await journey.withdraw();
    await journey.deliver();
    await journey.send(order);
    expect(steps(journey)).toEqual([
      'wallet-created', 'born', 'armed', 'withdrawn', 'delivered', 'courier-opened', 'courier-paid', 'exchange-paid',
    ]);
    expect(journey.get().trip.courier?.outcome).toBe('delivered');
    expect(journey.get().busy).toBeUndefined();
  });

  it('forgets the key of the new address, though it has no power', async () => {
    const store = memory();
    const journey = await withWallet(network(), store);
    await journey.openDeposit();
    expect(journey.get().trip.deposit).toEqual({ address: 'GDEPOSIT' });
    expect(JSON.stringify(new Journey(network(), store).get())).not.toContain('SDEAD');
  });

  it('makes the throwaway accounts once, however many steps ask for them', async () => {
    const ops = network();
    const journey = new Journey(ops, memory());
    journey.prepare();
    await journey.createWallet();
    await journey.openDeposit();
    expect(ops.makeAccounts).toHaveBeenCalledTimes(1);
  });

  it('ignores a second click while a step is running', async () => {
    const ops = network();
    const journey = new Journey(ops, memory());
    await Promise.all([journey.createWallet(), journey.createWallet()]);
    expect(ops.createWallet).toHaveBeenCalledTimes(1);
  });
});

describe('when a step fails', () => {
  it('says what the network said and does not move on', async () => {
    const journey = await withWallet(network({
      openDeposit: async (_a, _w, onStep) => {
        onStep('born', { ok: false, hash: 'bb', code: 'tx_too_late' });
        return { ok: false, address: 'G' };
      },
    }));
    await journey.openDeposit();
    expect(journey.get().problem).toEqual({ action: 'deposit', message: 'The network refused this step: tx_too_late.' });
    expect(journey.get().trip.deposit).toBeUndefined();
  });

  it('asks for accounts again after friendbot was down', async () => {
    const makeAccounts = vi.fn(async () => accounts).mockRejectedValueOnce(new TypeError('Failed to fetch'));
    const journey = new Journey(network({ makeAccounts }), memory());
    await journey.createWallet();
    expect(journey.get().problem?.message).toMatch(/did not answer/);
    await journey.createWallet();
    expect(journey.get().trip.wallet?.address).toBe('CWALLET');
    expect(journey.get().problem).toBeUndefined();
  });

  it('explains a closed passkey prompt', () => {
    expect(explain(new DOMException('The operation either timed out or was not allowed.', 'NotAllowedError'))).toMatch(/passkey prompt was closed/);
  });

  it('does not blame the passkey for a refusal by the exchange', () => {
    expect(explain(new Error('That address is not allowed to hold USDC.'))).toBe('That address is not allowed to hold USDC.');
  });

  it('explains a network that has no time', () => {
    for (const problem of ['Failed to fetch', 'preflight queue full; retry later']) {
      expect(explain(new Error(problem))).toBe('Stellar testnet did not answer. Nothing is lost, try again.');
    }
  });

  it('refuses to pay from a wallet it has no passkey for', async () => {
    const ops = network();
    const journey = new Journey(ops, memory());
    await journey.useWallet('CSOMEBODY');
    await journey.send(order);
    expect(journey.get().problem?.action).toBe('send');
    expect(ops.openCourier).not.toHaveBeenCalled();
  });
});

describe('a payment that was interrupted', () => {
  it('is saved before the passkey is asked for', async () => {
    const store = memory();
    const seen: boolean[] = [];
    const payCourier = async () => { seen.push(store.text!.includes('GCOURIER')); throw new DOMException('', 'NotAllowedError'); };
    const journey = await withWallet(network({ payCourier }), store);
    await journey.send(order);
    expect(seen).toEqual([true]);
    expect(journey.get().trip.courier).toMatchObject({ address: 'GCOURIER' });
  });

  it('continues after a reload without paying twice', async () => {
    const store = memory();
    // The page dies right after the wallet paid.
    const first = await withWallet(network({ payCourier: () => new Promise(() => {}) }), store);
    void first.send(order);
    await vi.waitFor(() => expect(store.text).toContain('GCOURIER'));

    const ops = network({ advanceCourier: vi.fn(async () => ({ progress: 'delivered', receipt: done }) as const) });
    const reloaded = new Journey(ops, store);
    await reloaded.resume();
    expect(ops.payCourier).not.toHaveBeenCalled();
    expect(reloaded.get().trip.courier?.outcome).toBe('delivered');
  });

  it('is continued by pressing send again, not replaced by a second courier', async () => {
    const payCourier = vi.fn(async () => done).mockRejectedValueOnce(new DOMException('', 'NotAllowedError'));
    const advanceCourier = vi.fn(async () => ({ progress: 'delivered', receipt: done }) as const)
      .mockResolvedValueOnce({ progress: 'waiting for the money' } as never)
      .mockResolvedValueOnce({ progress: 'waiting for the money' } as never);
    const ops = network({ payCourier, advanceCourier });
    const journey = await withWallet(ops);
    await journey.send(order);
    await journey.send(order);
    expect(ops.openCourier).toHaveBeenCalledTimes(1);
    expect(payCourier).toHaveBeenCalledTimes(2);
    expect(journey.get().trip.courier?.outcome).toBe('delivered');
  });

  it('is not forgotten by a reset', async () => {
    const journey = await withWallet(network({ payCourier: async () => { throw new Error('no'); } }));
    await journey.send(order);
    journey.reset();
    expect(journey.get().trip.courier).toBeDefined();
  });
});

describe('an exchange that refuses', () => {
  it('shows the refusal and then the refund', async () => {
    const refused = { ok: false, hash: 'cc', ledger: 9, code: 'payment_no_trust' };
    const advanceCourier = vi.fn(async () => ({ progress: 'refunded', receipt: done }) as const)
      .mockResolvedValueOnce({ progress: 'waiting for the money' } as never)
      .mockResolvedValueOnce({ progress: 'moving', receipt: refused } as never)
      .mockResolvedValueOnce({ progress: 'moving' } as never);
    const journey = await withWallet(network({ advanceCourier }));
    await journey.send({ ...order, refuse: true });
    expect(steps(journey).slice(-3)).toEqual(['courier-paid', 'exchange-paid', 'money-returned']);
    expect(journey.get().trip.log.at(-2)).toMatchObject({ ok: false, code: 'payment_no_trust' });
    expect(journey.get().trip.courier?.outcome).toBe('refunded');
  });
});

describe('what was saved', () => {
  it.each(['', 'null', '{', '{"log":7}'])('starts fresh from %j', (text) => {
    expect(new Journey(network(), memory(text)).get().trip).toEqual({ log: [] });
  });

  it('keeps the throwaway accounts through a reset', async () => {
    const journey = await withWallet(network());
    journey.reset();
    expect(journey.get().trip).toEqual({ accounts, log: [] });
  });
});
