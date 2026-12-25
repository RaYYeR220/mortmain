import type { Receipt } from 'mortmain-sdk';

/**
 * One visitor's trip: wallet, deposit address, a withdrawal from the test exchange,
 * and a payment back. Every finished step is saved, so a reload continues where the
 * money is. What the network says always wins over what was saved.
 */

export type Action = 'wallet' | 'deposit' | 'withdraw' | 'deliver' | 'send';

export type StepName =
  | 'wallet-created'
  | 'born'
  | 'armed'
  | 'recorded'
  | 'withdrawn'
  | 'delivered'
  | 'courier-opened'
  | 'courier-paid'
  | 'exchange-paid'
  | 'money-returned';

export interface LogEntry {
  step: StepName;
  ok: boolean;
  hash: string;
  ledger?: number;
  code?: string;
}

export interface Order {
  /** Stroops. */
  amount: string;
  memo: string;
  /** Send to the exchange that does not accept the token, to see the money come back. */
  refuse: boolean;
}

export interface CourierRecord extends Order {
  address: string;
  /** Everything needed to finish or refund it. */
  json: string;
  outcome?: 'delivered' | 'refunded';
}

export interface Trip {
  /** Secrets of throwaway testnet accounts. They hold free test money only. */
  accounts?: Accounts;
  wallet?: { address: string; passkey: boolean };
  deposit?: { address: string; deadKey: string };
  courier?: CourierRecord;
  log: LogEntry[];
}

export interface Accounts {
  /** Pays every fee, so the wallet never needs XLM. */
  payer: string;
  exchange: string;
  refusingExchange: string;
  /** USDC, or XLM on days when testnet USDC cannot be bought. */
  asset: 'USDC' | 'XLM';
}

export type CourierProgress = 'waiting for the money' | 'moving' | 'delivered' | 'refunded';

/** Everything the trip does to the outside world. */
export interface Operations {
  makeAccounts(): Promise<Accounts>;
  createWallet(accounts: Accounts): Promise<{ address: string; receipt: Receipt }>;
  /** Throws an error made for people if the address cannot be used as a wallet. */
  checkWallet(address: string): void;
  openDeposit(
    accounts: Accounts,
    wallet: string,
    onStep: (step: 'born' | 'armed' | 'recorded', receipt: Receipt) => void,
  ): Promise<{ ok: boolean; address: string; deadKey: string }>;
  withdraw(accounts: Accounts, deposit: string): Promise<Receipt>;
  deliver(accounts: Accounts, deposit: string): Promise<Receipt[]>;
  openCourier(accounts: Accounts, wallet: string, order: Order): Promise<{ address: string; json: string; receipt: Receipt }>;
  /** Asks for the passkey. */
  payCourier(accounts: Accounts, courier: CourierRecord): Promise<Receipt>;
  advanceCourier(accounts: Accounts, courier: CourierRecord): Promise<{ progress: CourierProgress; receipt?: Receipt }>;
  pause(): Promise<void>;
}

export interface JourneyState {
  trip: Trip;
  busy?: Action;
  problem?: { action: Action; message: string };
}

export interface Store {
  load(): string | null;
  save(text: string): void;
}

/** A step that the network refused. */
class Refused extends Error {
  constructor(receipt: Receipt) {
    super(`The network refused this step: ${receipt.code ?? 'no reason given'}.`);
  }
}

export function explain(error: unknown): string {
  const { name = '', message = '' } = error instanceof Error ? error : {};
  if (name === 'NotAllowedError' || /timed out or was not allowed/i.test(message)) {
    return 'The passkey prompt was closed before it finished. Nothing was sent.';
  }
  if (/failed to fetch|networkerror|load failed/i.test(message)) {
    return 'Stellar testnet did not answer. Nothing is lost, try again.';
  }
  return message || 'Something went wrong. Nothing is lost, try again.';
}

function read(store: Store): Trip {
  try {
    const saved = JSON.parse(store.load() ?? '');
    if (Array.isArray(saved?.log)) return saved;
  } catch {
    // Nothing saved, or not by us. Start fresh.
  }
  return { log: [] };
}

export class Journey {
  private state: JourneyState;
  private listeners = new Set<() => void>();
  private accounts: Promise<Accounts> | undefined;

  constructor(
    private readonly ops: Operations,
    private readonly store: Store,
  ) {
    this.state = { trip: read(store) };
  }

  readonly get = (): JourneyState => this.state;

  readonly subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  };

  /** Makes the throwaway accounts ahead of time, so the first click does not wait for them. */
  prepare(): void {
    this.requireAccounts().catch(() => {}); // The first action asks again and reports it.
  }

  createWallet = () =>
    this.run('wallet', async (accounts) => {
      const { address, receipt } = await this.ops.createWallet(accounts);
      this.record('wallet-created', receipt);
      this.keep({ wallet: { address, passkey: true } });
    });

  useWallet = (address: string) =>
    this.run('wallet', async () => {
      this.ops.checkWallet(address);
      this.keep({ wallet: { address, passkey: false } });
    });

  openDeposit = () =>
    this.run('deposit', async (accounts) => {
      const { wallet } = this.state.trip;
      if (!wallet || this.state.trip.deposit) return;
      const opened = await this.ops.openDeposit(accounts, wallet.address, (step, receipt) => this.record(step, receipt));
      if (opened.ok) this.keep({ deposit: { address: opened.address, deadKey: opened.deadKey } });
    });

  withdraw = () =>
    this.run('withdraw', async (accounts) => {
      const { deposit } = this.state.trip;
      if (deposit) this.record('withdrawn', await this.ops.withdraw(accounts, deposit.address));
    });

  deliver = () =>
    this.run('deliver', async (accounts) => {
      const { deposit } = this.state.trip;
      if (!deposit) return;
      for (const receipt of await this.ops.deliver(accounts, deposit.address)) this.record('delivered', receipt);
    });

  /** Opens a courier, has the passkey pay it and follows it to the end. */
  send = (order: Order) =>
    this.run('send', async (accounts) => {
      const { wallet, courier } = this.state.trip;
      if (!wallet?.passkey) throw new Error('Only a wallet created on this page can pay from here.');
      if (courier && !courier.outcome) return this.follow(accounts, courier);
      const { address, json, receipt } = await this.ops.openCourier(accounts, wallet.address, order);
      this.record('courier-opened', receipt);
      // Saved before any money goes there, so a reload can always finish it.
      const opened: CourierRecord = { ...order, address, json };
      this.keep({ courier: opened });
      await this.follow(accounts, opened);
    });

  /** Continues a payment that a reload interrupted. */
  resume = async (): Promise<void> => {
    const { courier } = this.state.trip;
    if (!courier || courier.outcome) return;
    await this.run('send', (accounts) => this.follow(accounts, courier));
  };

  /** Forgets everything, unless money is on its way. */
  reset = (): void => {
    const { trip, busy } = this.state;
    if (busy || (trip.courier && !trip.courier.outcome)) return;
    this.set({ trip: { ...(trip.accounts && { accounts: trip.accounts }), log: [] } });
    this.save();
  };

  private async follow(accounts: Accounts, courier: CourierRecord): Promise<void> {
    let asked = false;
    for (;;) {
      const { progress, receipt } = await this.ops.advanceCourier(accounts, courier);
      if (progress === 'delivered' || progress === 'refunded') {
        if (receipt) this.record(progress === 'delivered' ? 'exchange-paid' : 'money-returned', receipt);
        this.keep({ courier: { ...courier, outcome: progress } });
        return;
      }
      // A refused payment to the exchange is part of the story: the money comes back later.
      if (receipt && !receipt.ok) this.note('exchange-paid', receipt);
      // The network is asked first, so a reload never leads to paying twice.
      if (progress === 'waiting for the money' && !asked) {
        asked = true;
        this.record('courier-paid', await this.ops.payCourier(accounts, courier));
      } else {
        await this.ops.pause();
      }
    }
  }

  private async run(action: Action, work: (accounts: Accounts) => Promise<void>): Promise<void> {
    if (this.state.busy) return;
    this.set({ trip: this.state.trip, busy: action });
    try {
      await work(await this.requireAccounts());
      this.set({ trip: this.state.trip });
    } catch (error) {
      this.set({ trip: this.state.trip, problem: { action, message: explain(error) } });
    }
  }

  private requireAccounts(): Promise<Accounts> {
    const { accounts } = this.state.trip;
    if (accounts) return Promise.resolve(accounts);
    this.accounts ??= this.ops.makeAccounts().then(
      (made) => {
        this.keep({ accounts: made });
        return made;
      },
      (error) => {
        this.accounts = undefined;
        throw error;
      },
    );
    return this.accounts;
  }

  /** Writes a step down and stops the action if the network refused it. */
  private record(step: StepName, receipt: Receipt): void {
    this.note(step, receipt);
    if (!receipt.ok) throw new Refused(receipt);
  }

  private note(step: StepName, { ok, hash, ledger, code }: Receipt): void {
    const entry: LogEntry = { step, ok, hash, ...(ledger !== undefined && { ledger }), ...(code !== undefined && { code }) };
    this.keep({ log: [...this.state.trip.log, entry] });
  }

  private keep(change: Partial<Trip>): void {
    this.set({ ...this.state, trip: { ...this.state.trip, ...change } });
    this.save();
  }

  private save(): void {
    this.store.save(JSON.stringify(this.state.trip));
  }

  private set(state: JourneyState): void {
    this.state = state;
    for (const listener of this.listeners) listener();
  }
}
