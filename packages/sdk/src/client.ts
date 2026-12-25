import {
  Account,
  Address,
  Asset,
  BASE_FEE,
  Contract,
  FeeBumpTransaction,
  Keypair,
  Operation,
  SorobanDataBuilder,
  StrKey,
  Transaction,
  TransactionBuilder,
  nativeToScVal,
  rpc,
  scValToNative,
  xdr,
} from '@stellar/stellar-sdk';
import { toHex } from './derive.js';
import { assetToString, type Network } from './network.js';
import { LIFE, planFromScVal, type Plan } from './plan.js';
import { codeKey, instanceKey, planKey } from './resources.js';

/** Errors of the forwarder contract, by number. */
export const FORWARDER_ERRORS: Record<number, string> = {
  1: 'plan_mismatch',
  2: 'not_armed',
  3: 'nothing_to_sweep',
  4: 'bad_plan',
  5: 'token_not_listed',
};

export interface Receipt {
  ok: boolean;
  /** Absent when the network refused the transaction before it had a place in a ledger. */
  ledger?: number;
  hash: string;
  /** Why it failed, for example `tx_bad_auth` or `payment_no_trust`. */
  code?: string;
  returnValue?: unknown;
}

export interface Signer {
  type: 'ed25519' | 'preauth' | 'other';
  /** Hex hash for pre-authorised transactions, G-address for keys. */
  key: string;
  weight: number;
}

export interface AccountView {
  sequence: bigint;
  /** Stroops. */
  xlm: bigint;
  masterWeight: number;
  thresholds: [low: number, medium: number, high: number];
  signers: Signer[];
  subentries: number;
  /** Reserves of this account paid by somebody else. */
  sponsored: number;
  /** Reserves this account pays for others. */
  sponsoring: number;
  /** Stroops promised to open offers. */
  sellingLiabilities: bigint;
}

export interface TrustlineView {
  balance: bigint;
  limit: bigint;
  authorized: boolean;
}

type Json = string | number | boolean | null | Json[] | { [key: string]: Json };

/** Reduces a transaction result to the one code that explains it. */
export function resultCode(json: Json): string {
  if (typeof json === 'string') return json;
  if (!json || typeof json !== 'object' || Array.isArray(json)) return 'unknown';
  const inner = json['tx_fee_bump_inner_failed'] ?? json['tx_fee_bump_inner_success'];
  if (inner && typeof inner === 'object' && !Array.isArray(inner)) {
    return resultCode((inner['result'] as { [key: string]: Json })['result']!);
  }
  const ops = json['tx_failed'];
  if (Array.isArray(ops)) {
    for (const op of ops) {
      if (typeof op === 'string') return op;
      const outcome = (op as { [key: string]: Json })['op_inner'];
      const [entry] = Object.entries((outcome ?? op) as { [key: string]: Json });
      if (entry && typeof entry[1] === 'string' && entry[1] !== 'success') return `${entry[0]}_${entry[1]}`;
    }
  }
  return Object.keys(json)[0] ?? 'unknown';
}

/** Turns a host error into a readable code. */
export function simulationCode(error: string): string {
  const contract = /Error\(Contract, #(\d+)\)/.exec(error);
  if (contract) return FORWARDER_ERRORS[Number(contract[1])] ?? `contract_error_${contract[1]}`;
  return /Error\((\w+), (\w+)\)/.exec(error)?.slice(1).join('_').toLowerCase() ?? 'simulation_failed';
}

/** Most a stranger pays for delivering somebody else's money: 5 XLM. A delivery costs 0.01 to 0.3. */
const MAX_CALL_FEE = 50_000_000n;
/** Extending the shared forwarder for the full time costs about 14 XLM. */
const MAX_STORAGE_FEE = 300_000_000n;

/** Ledgers in 30 days. */
const MONTH = 518_400;

const pause = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

export class Client {
  readonly rpc: rpc.Server;

  constructor(readonly net: Network) {
    this.rpc = new rpc.Server(net.rpcUrl, { allowHttp: net.name === 'private' });
  }

  /** A new account filled with free test money. Testnet only. */
  async throwawayAccount(): Promise<Keypair> {
    if (!this.net.friendbotUrl) throw new Error('Free accounts exist on testnet only.');
    const account = Keypair.random();
    const response = await fetch(`${this.net.friendbotUrl}/?addr=${account.publicKey()}`);
    if (!response.ok) throw new Error(`Friendbot answered ${response.status}. Try again in a minute.`);
    return account;
  }

  /** The last ledger, and what an account has to keep per entry on that day, in stroops. */
  async latest(): Promise<{ ledger: number; baseReserve: bigint }> {
    const { sequence, headerXdr } = await this.rpc.getLatestLedger();
    return { ledger: sequence, baseReserve: BigInt(headerXdr.baseReserve) };
  }

  async latestLedger(): Promise<number> {
    return (await this.latest()).ledger;
  }

  /** Sends a transaction and waits until the network has decided. */
  async submit(tx: Transaction | FeeBumpTransaction): Promise<Receipt> {
    const hash = toHex(tx.hash());
    let sent = await this.rpc.sendTransaction(tx);
    for (let i = 0; sent.status === 'TRY_AGAIN_LATER' && i < 5; i++) {
      await pause(2_000);
      sent = await this.rpc.sendTransaction(tx);
    }
    if (sent.status === 'ERROR') {
      const result = sent.errorResult?.toJson() as { result: Json } | undefined;
      return { ok: false, hash, code: result ? resultCode(result.result) : 'rejected' };
    }
    if (sent.status === 'TRY_AGAIN_LATER') return { ok: false, hash, code: 'network_busy' };

    for (let i = 0; i < 60; i++) {
      await pause(1_000);
      const got = await this.rpc.getTransaction(hash);
      if (got.status === rpc.Api.GetTransactionStatus.NOT_FOUND) continue;
      if (got.status === rpc.Api.GetTransactionStatus.SUCCESS) {
        const receipt: Receipt = { ok: true, hash, ledger: got.ledger };
        if (got.returnValue) receipt.returnValue = scValToNative(got.returnValue);
        return receipt;
      }
      const result = got.resultXdr.toJson() as { result: Json };
      return { ok: false, hash, ledger: got.ledger, code: resultCode(result.result) };
    }
    return { ok: false, hash, code: 'timed_out' };
  }

  /** Signs and sends classic operations from `payer`. */
  async send(payer: Keypair, operations: xdr.Operation[], extraSigners: Keypair[] = []): Promise<Receipt> {
    const builder = new TransactionBuilder(await this.rpc.getAccount(payer.publicKey()), {
      fee: String(Number(BASE_FEE) * 100),
      networkPassphrase: this.net.passphrase,
    }).setTimeout(120);
    for (const op of operations) builder.addOperation(op);
    const tx = builder.build();
    tx.sign(payer, ...extraSigners);
    return this.submit(tx);
  }

  /**
   * Pays the fee of a transaction that is already authorised by its hash.
   * `payer` gets no say over what the transaction does.
   */
  async sponsor(inner: Transaction, payer: Keypair): Promise<Receipt> {
    const fee = BigInt(inner.fee) + BigInt(inner.operations.length + 1) * BigInt(BASE_FEE) * 100n;
    const bump = TransactionBuilder.buildFeeBumpTransaction(payer, String(fee), inner, this.net.passphrase);
    bump.sign(payer);
    return this.submit(bump);
  }

  /**
   * Why a renewal would fail if it ran now, or undefined if it would work. Costs
   * nothing. Its fee, instructions and footprint were fixed long ago, so what it
   * needs today is compared with those.
   */
  async rehearse(tx: Transaction): Promise<string | undefined> {
    const sim = await this.rpc.simulateTransaction(tx);
    if (rpc.Api.isSimulationError(sim)) return simulationCode(sim.error);
    const today = sim.transactionData.build();
    // The network would restore archived entries on the fly, but only if the footprint said so.
    if (today.ext.type === 'resourceExt' && today.ext.resourceExt.archivedSorobanEntries.length > 0) return 'entry_archived';
    const { ext } = (tx.toEnvelope() as xdr.TransactionEnvelopeTx).v1.tx;
    const fixed = (ext as xdr.TransactionExtSorobanData).sorobanData;
    const needed = today.resources;
    const keys = ({ footprint }: xdr.SorobanResources) =>
      [...footprint.readOnly, ...footprint.readWrite].map((key) => key.toXdr('base64'));
    const known = new Set(keys(fixed.resources));
    const fits =
      BigInt(sim.minResourceFee) <= BigInt(fixed.resourceFee) &&
      needed.instructions <= fixed.resources.instructions &&
      keys(needed).every((key) => known.has(key));
    return fits ? undefined : 'over_fixed_limits';
  }

  /** Calls a contract from `payer`, after a dry run that catches refusals for free. */
  async invoke(payer: Keypair, contract: string, method: string, args: xdr.ScVal[]): Promise<Receipt> {
    const op = Operation.invokeContractFunction({ contract, function: method, args });
    return this.prepareAndSubmit(payer, op);
  }

  /** Delivers what `address` holds of `token`, except for `leave`, to its wallet. Anyone may do this. */
  async sweep(address: string, token: string, payer: Keypair, leave = 0n): Promise<Receipt> {
    const args = [new Address(address).toScVal(), new Address(token).toScVal(), nativeToScVal(leave, { type: 'i128' })];
    const op = Operation.invokeContractFunction({ contract: this.net.forwarder, function: 'sweep', args });
    // A delivery needs nobody's permission. Anything that asks for the payer's is a trap.
    return this.prepareAndSubmit(payer, op, { allowAuth: false });
  }

  private async prepareAndSubmit(
    payer: Keypair,
    op: xdr.Operation,
    o: { data?: xdr.SorobanTransactionData; allowAuth?: boolean; maxFee?: bigint } = {},
  ): Promise<Receipt> {
    const { data, allowAuth = true, maxFee = MAX_CALL_FEE } = o;
    const builder = new TransactionBuilder(await this.rpc.getAccount(payer.publicKey()), {
      fee: String(Number(BASE_FEE) * 100),
      networkPassphrase: this.net.passphrase,
    })
      .addOperation(op)
      .setTimeout(120);
    if (data) builder.setSorobanData(data);
    const built = builder.build();
    const sim = await this.rpc.simulateTransaction(built);
    if (rpc.Api.isSimulationError(sim)) return { ok: false, hash: '', code: simulationCode(sim.error) };
    if (!allowAuth && sim.result?.auth.length) return { ok: false, hash: '', code: 'asks_for_a_signature' };
    if (BigInt(sim.minResourceFee) > maxFee) return { ok: false, hash: '', code: 'costs_too_much' };
    const tx = rpc.assembleTransaction(built, sim).build();
    tx.sign(payer);
    return this.submit(tx);
  }

  async account(address: string): Promise<AccountView | undefined> {
    const key = xdr.LedgerKey.account(
      new xdr.LedgerKeyAccount({ accountId: Keypair.fromPublicKey(address).xdrAccountId() }),
    );
    const [entry] = (await this.rpc.getLedgerEntries(key)).entries;
    if (!entry) return undefined;
    const { account } = entry.val as xdr.LedgerEntryDataAccount;
    const [masterWeight, low, medium, high] = account.thresholds.toXdr() as unknown as number[];
    const v1 = account.ext.type === 'v1' ? account.ext.v1 : undefined;
    const v2 = v1?.ext.type === 'v2' ? v1.ext.v2 : undefined;
    return {
      sequence: BigInt(account.seqNum),
      xlm: BigInt(account.balance),
      masterWeight: masterWeight!,
      thresholds: [low!, medium!, high!],
      signers: account.signers.map(({ key: k, weight }): Signer => {
        if (k.type === 'signerKeyTypePreAuthTx') return { type: 'preauth', key: toHex(k.preAuthTx.toXdr()), weight };
        if (k.type === 'signerKeyTypeEd25519') {
          return { type: 'ed25519', key: StrKey.encodeEd25519PublicKey(k.ed25519.toXdr() as never), weight };
        }
        return { type: 'other', key: k.type, weight };
      }),
      subentries: account.numSubEntries,
      sponsored: v2?.numSponsored ?? 0,
      sponsoring: v2?.numSponsoring ?? 0,
      sellingLiabilities: BigInt(v1?.liabilities.selling ?? 0),
    };
  }

  /** What `address` holds of `asset`, in stroops. Zero when it cannot hold it. */
  async balance(address: string, asset: Asset): Promise<bigint> {
    if (StrKey.isValidContract(address)) {
      const { balanceEntry } = await this.rpc.getSACBalance(address, asset, this.net.passphrase);
      return BigInt(balanceEntry?.amount ?? 0);
    }
    if (asset.isNative()) return (await this.account(address))?.xlm ?? 0n;
    return (await this.trustline(address, asset))?.balance ?? 0n;
  }

  /** The trustline of a classic account, if it has one for this asset. */
  async trustline(address: string, asset: Asset): Promise<TrustlineView | undefined> {
    const key = xdr.LedgerKey.trustline(
      new xdr.LedgerKeyTrustLine({
        accountId: Keypair.fromPublicKey(address).xdrAccountId(),
        asset: asset.toTrustLineXdrObject(),
      }),
    );
    const [entry] = (await this.rpc.getLedgerEntries(key)).entries;
    if (!entry) return undefined;
    const { trustLine } = entry.val as xdr.LedgerEntryDataTrustline;
    return { balance: trustLine.balance, limit: trustLine.limit, authorized: (trustLine.flags & 1) === 1 };
  }

  /** The plan the forwarder has on record for `address`, and how long the record lives. */
  async boundPlan(address: string): Promise<{ plan: Plan; liveUntil: number } | undefined> {
    const [entry] = (await this.rpc.getLedgerEntries(planKey(this.net.forwarder, address))).entries;
    if (!entry) return undefined;
    const { contractData } = entry.val as xdr.LedgerEntryDataContractData;
    return { plan: planFromScVal(contractData.val), liveUntil: entry.liveUntilLedgerSeq ?? 0 };
  }

  /**
   * Keeps everything an address depends on in live storage for another 173 days,
   * restoring it first if it was archived. Anyone may do this. Pays only for what has
   * lost more than a month, so repeating it costs nothing.
   *
   * Renewals and deliveries do the same for all but the forwarder's code, which is
   * shared by every address and costs about 14 XLM for the full time.
   */
  async extendStorage(address: string, payer: Keypair): Promise<Receipt> {
    const tokens = (await this.boundPlan(address))?.plan.tokens ?? [];
    const life = Math.min(LIFE, await this.longestLife());
    return this.wakeContracts(tokens, payer, { address, lasting: life - MONTH, extendTo: life });
  }

  /** Ledgers an entry can be kept for at most. A network setting, 180 days today. */
  async longestLife(): Promise<number> {
    const { configSettingStateArchival } = xdr.ConfigSettingId;
    const key = xdr.LedgerKey.configSetting(new xdr.LedgerKeyConfigSetting({ configSettingId: configSettingStateArchival }));
    const [entry] = (await this.rpc.getLedgerEntries(key)).entries;
    const { configSetting } = entry!.val as xdr.LedgerEntryDataConfigSetting;
    return (configSetting as xdr.ConfigSettingEntryStateArchival).stateArchivalSettings.maxEntryTtl - 1;
  }

  /**
   * Restores whatever a renewal over `tokens` reads, if it was archived, and extends
   * what would be archived within `lasting` ledgers. Costs nothing if there is nothing
   * to do. A renewal that meets an archived entry fails and is used up, so this goes
   * first, and nothing is submitted unless it says ok.
   */
  async wakeContracts(
    tokens: string[],
    payer: Keypair,
    o: { address?: string; lasting?: number; extendTo?: number } = {},
  ): Promise<Receipt> {
    const { address, lasting = 0, extendTo = lasting + MONTH } = o;
    const needed = this.sharedKeys(tokens);
    const record = address ? [planKey(this.net.forwarder, address)] : [];
    const restored = await this.restore(needed, payer, record);
    if (!restored.ok || lasting === 0) return restored;

    const { entries, latestLedger } = await this.rpc.getLedgerEntries(...needed, ...record);
    const aging = entries.filter((e) => (e.liveUntilLedgerSeq ?? Infinity) - latestLedger < lasting);
    if (aging.length === 0) return restored;
    return this.prepareAndSubmit(payer, Operation.extendFootprintTtl({ extendTo }), {
      data: new SorobanDataBuilder().setReadOnly(aging.map((e) => e.key)).build(),
      maxFee: MAX_STORAGE_FEE,
    });
  }

  /** The last ledger at which the forwarder and these tokens are all live; 0 if one is missing. */
  async contractsLiveUntil(tokens: string[]): Promise<number> {
    const keys = this.sharedKeys(tokens);
    const { entries } = await this.rpc.getLedgerEntries(...keys);
    return entries.length < keys.length ? 0 : Math.min(...entries.map((e) => e.liveUntilLedgerSeq ?? 0));
  }

  private sharedKeys(tokens: string[]): xdr.LedgerKey[] {
    return [instanceKey(this.net.forwarder), codeKey(this.net.wasmHash), ...tokens.map(instanceKey)];
  }

  /** `needed` entries have to exist. `optional` ones may be missing, but not archived. */
  private async restore(needed: xdr.LedgerKey[], payer: Keypair, optional: xdr.LedgerKey[] = []): Promise<Receipt> {
    const id = (key: xdr.LedgerKey) => key.toXdr('base64');
    const { entries, latestLedger } = await this.rpc.getLedgerEntries(...needed, ...optional);
    const isLive = (e: { liveUntilLedgerSeq?: number }) => (e.liveUntilLedgerSeq ?? Infinity) >= latestLedger;
    const live = new Set(entries.filter(isLive).map((e) => id(e.key)));
    const found = new Set(entries.map((e) => id(e.key)));
    const asleep = [...needed, ...optional.filter((k) => found.has(id(k)))].filter((k) => !live.has(id(k)));
    if (asleep.length === 0) return { ok: true, hash: '' };
    return this.prepareAndSubmit(payer, Operation.restoreFootprint({}), {
      data: new SorobanDataBuilder().setReadWrite(asleep).build(),
      maxFee: MAX_STORAGE_FEE,
    });
  }

  /** True when every contract is deployed and a built-in Stellar asset, so calling it runs nobody's code. */
  async areStellarAssets(contracts: string[]): Promise<boolean> {
    const { entries } = await this.rpc.getLedgerEntries(...contracts.map(instanceKey));
    const builtIn = entries.filter(({ val }) => {
      const instance = (val as xdr.LedgerEntryDataContractData).contractData.val as xdr.ScValContractInstance;
      return instance.instance.executable.type === 'contractExecutableStellarAsset';
    });
    return builtIn.length === contracts.length;
  }

  /** Whether the issuer of `token` lets `holder` have it. Issuers of regulated assets decide case by case. */
  async mayHold(holder: string, token: string): Promise<boolean> {
    const nobody = new Account(StrKey.encodeEd25519PublicKey(new Uint8Array(32) as never), '0');
    const question = new TransactionBuilder(nobody, { fee: BASE_FEE, networkPassphrase: this.net.passphrase })
      .addOperation(new Contract(token).call('authorized', new Address(holder).toScVal()))
      .setTimeout(0)
      .build();
    const sim = await this.rpc.simulateTransaction(question);
    return !rpc.Api.isSimulationError(sim) && !!sim.result && scValToNative(sim.result.retval) === true;
  }

  /** Deploys the built-in contract of a classic asset. Anyone may, once per asset. */
  async deployAsset(asset: Asset, payer: Keypair): Promise<Receipt> {
    return this.prepareAndSubmit(payer, Operation.createStellarAssetContract({ asset }));
  }

  /** Every asset can have a contract, but somebody has to deploy it once. Nothing here works before that. */
  async requireContracts(assets: Asset[]): Promise<void> {
    for (const asset of assets) {
      if (!(await this.areStellarAssets([asset.contractId(this.net.passphrase)]))) {
        const name = assetToString(asset);
        throw new Error(`${name} has no contract on ${this.net.name} yet. Deploy it with "stellar contract asset deploy --asset ${name}".`);
      }
    }
  }
}
