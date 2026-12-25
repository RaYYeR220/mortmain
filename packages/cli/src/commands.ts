import { readFileSync, writeFileSync } from 'node:fs';
import { parseArgs, type ParseArgsConfig } from 'node:util';
import { Asset, Keypair, Operation, StrKey } from '@stellar/stellar-sdk';
import {
  Client,
  CourierError,
  MAINNET,
  PlanError,
  TESTNET,
  advance,
  audit,
  checkDestination,
  courierFromJson,
  courierToJson,
  hashOf,
  loadChain,
  missingReserve,
  openAddress,
  openCourier,
  parseAsset,
  recover,
  renew,
  sweepAll,
  type Chain,
  type Courier,
  type CourierInput,
  type CourierState,
} from 'mortmain-sdk';
import { amountText, parseAmount, receiptLine, reportLines, toJson } from './output.js';

export const HELP = `mortmain: Stellar deposit addresses with no usable key

  new --to C...            Open an address that delivers only to this wallet
      --asset ASSET          Token to accept, repeatable (default: USDC). XLM always is
      --exit-key G...        Recovery key, off by default. Shown by every audit
      --exit-gap N           Ledgers without activity before it works
      --show-dead-key        Print the key. It has no power
  audit G...               Check every guarantee against the live network
  derive G...              Recompute the renewal chain and print its hashes
  renew G...               Run the renewals that are due. Anyone may
  sweep G...               Deliver what the address holds. Anyone may
  keep G...                Renew, deliver and extend storage, again and again
      --once                 One round
      --interval N           Seconds between rounds (default: 60)
  recover G...             Take over an idle address with its recovery key, which is
                           read from MORTMAIN_RECOVERY. Ends the renewals for good
  send --to G... --from C... --amount N
                           Pay an exchange from a contract wallet
      --asset ASSET          Default: USDC
      --memo TEXT, --memo-id N, --no-memo
                             What the exchange shows next to its address
      --from-payer           The payer brings the money, not the wallet
  resume FILE              Finish or refund a payment that was interrupted

  --network testnet|mainnet  Default: testnet
  --json                     Machine-readable output

ASSET is XLM, USDC or CODE:ISSUER. Fees and reserves are paid by the secret key in
MORTMAIN_PAYER. On testnet, a free throwaway account is used without it.
Exit codes: 0 done, 1 refused or broken, 2 wrong usage.
`;

class UsageError extends Error {}

const OPTIONS = {
  network: { type: 'string', default: 'testnet' },
  json: { type: 'boolean', default: false },
  help: { type: 'boolean', short: 'h', default: false },
  to: { type: 'string' },
  from: { type: 'string' },
  asset: { type: 'string', multiple: true },
  amount: { type: 'string' },
  memo: { type: 'string' },
  'memo-id': { type: 'string' },
  'no-memo': { type: 'boolean', default: false },
  'from-payer': { type: 'boolean', default: false },
  'exit-key': { type: 'string' },
  'exit-gap': { type: 'string' },
  'show-dead-key': { type: 'boolean', default: false },
  once: { type: 'boolean', default: false },
  interval: { type: 'string', default: '60' },
} as const satisfies ParseArgsConfig['options'];

type Flags = ReturnType<typeof parseArgs<{ options: typeof OPTIONS; allowPositionals: true }>>['values'];

interface Context {
  client: Client;
  flags: Flags;
  target: string | undefined;
  payer: () => Promise<Keypair>;
  /** The secret key in this environment variable. */
  secret: (name: string) => Keypair | undefined;
  /** Prints for people; silent with --json. */
  say: (line: string) => void;
  /** Prints the result for programs; silent without --json. */
  result: (value: unknown) => void;
}

const pause = (seconds: number) => new Promise((resolve) => setTimeout(resolve, seconds * 1_000));

function required(value: string | undefined, name: string): string {
  if (!value) throw new UsageError(`${name} is missing.`);
  return value;
}

function wholeNumber(text: string, name: string): number {
  if (!/^\d+$/.test(text) || Number(text) === 0) throw new UsageError(`${name} has to be a whole number above zero.`);
  return Number(text);
}

function classicAddress(ctx: Context): string {
  const address = required(ctx.target, 'The G-address');
  if (!StrKey.isValidEd25519PublicKey(address)) throw new UsageError(`"${address}" is not a valid G-address.`);
  return address;
}

async function chainOf(ctx: Context): Promise<Chain> {
  const address = classicAddress(ctx);
  const chain = await loadChain(ctx.client, address);
  if (!chain) throw new Error(`${address} is not a Mortmain address, or it was never armed.`);
  return chain;
}

function assetNames(ctx: Context, chain: Chain): (token: string) => string {
  const { net } = ctx.client;
  const known = new Map(['XLM', 'USDC'].map((n) => [parseAsset(net, n).contractId(net.passphrase), n]));
  return (token) => known.get(token) ?? (chain.input.plan.tokens.includes(token) ? token : 'unknown token');
}

async function open(ctx: Context): Promise<number> {
  const { client, flags, say } = ctx;
  const to = required(flags.to, '--to');
  const assets = (flags.asset ?? ['USDC']).map((a) => parseAsset(client.net, a));
  const exitKey = flags['exit-key'];
  const exit = exitKey && { key: exitKey, gap: wholeNumber(required(flags['exit-gap'], '--exit-gap'), '--exit-gap') };

  const labels = { born: 'born without a usable key', armed: 'first renewal' };
  const opened = await openAddress(client, {
    to,
    assets,
    funder: await ctx.payer(),
    ...(exit && { exit }),
    onStep: (step, receipt) => say(receiptLine(labels[step], receipt, client.net.name)),
  });
  const names = [...new Set([...assets, Asset.native()].map((a) => (a.isNative() ? 'XLM' : a.code)))].join(', ');
  if (opened.ok) say(`\n${opened.address}\nAccepts ${names} and delivers only to ${to}.`);
  const deadKey = flags['show-dead-key'] ? { deadKey: opened.deadKey } : {};
  if (deadKey.deadKey) say(`Its key, which has no power: ${opened.deadKey}`);
  const { ok, address, chain, receipts } = opened;
  ctx.result({ ok, address, wallet: to, digest: chain.digest, receipts, ...deadKey });
  return ok ? 0 : 1;
}

async function check(ctx: Context): Promise<number> {
  const report = await audit(ctx.client, classicAddress(ctx));
  reportLines(report).forEach(ctx.say);
  ctx.result(report);
  return report.verdict === 'sound' || report.verdict === 'warning' ? 0 : 1;
}

async function derive(ctx: Context): Promise<number> {
  const chain = await chainOf(ctx);
  const links = chain.links.map((l) => ({
    link: l.index,
    opensAt: l.opensAt,
    until: l.until,
    signerTx: l.signerTx && hashOf(l.signerTx),
    armTx: hashOf(l.armTx),
  }));
  for (const l of links) ctx.say(`${String(l.link).padStart(3)}  ledger ${l.opensAt}  ${l.signerTx ?? 'done at birth'.padEnd(64)}  ${l.armTx}`);
  ctx.say(`digest ${chain.digest}`);
  ctx.result({ digest: chain.digest, plan: chain.input.plan, links });
  return 0;
}

async function runRenewals(ctx: Context, chain: Chain): Promise<boolean> {
  const done = await renew(ctx.client, chain, await ctx.payer());
  for (const { step, receipt } of done) {
    ctx.say(receiptLine(`link ${step.link} ${step.kind === 'arm' ? 'renewed' : 'unlocked'}`, receipt, ctx.client.net.name));
  }
  if (done.length === 0) ctx.say('Nothing to renew yet.');
  if (done.at(-1)?.receipt.code === 'low_reserve') {
    const missing = amountText(await missingReserve(ctx.client, chain));
    ctx.say(`The network now asks accounts to hold more XLM. Send ${missing} XLM to the address, then renew it.`);
  }
  ctx.result({ renewals: done.map(({ step, receipt }) => ({ link: step.link, kind: step.kind, ...receipt })) });
  return done.every((d) => d.receipt.ok);
}

async function runSweeps(ctx: Context, chain: Chain): Promise<boolean> {
  const done = await sweepAll(ctx.client, chain, await ctx.payer());
  const name = assetNames(ctx, chain);
  for (const { step: token, receipt } of done) {
    const amount = receipt.ok ? `${amountText(receipt.returnValue as bigint)} ` : '';
    ctx.say(receiptLine(`${amount}${name(token)} to ${chain.input.plan.to}`, receipt, ctx.client.net.name));
  }
  if (done.length === 0) ctx.say('Nothing to deliver.');
  ctx.result({ deliveries: done.map(({ step, receipt }) => ({ token: step, ...receipt })) });
  return done.every((d) => d.receipt.ok);
}

async function keep(ctx: Context): Promise<number> {
  const interval = wholeNumber(ctx.flags.interval, '--interval');
  const chain = await chainOf(ctx);
  for (;;) {
    let ok = await runRenewals(ctx, chain);
    ok = (await runSweeps(ctx, chain)) && ok;
    const storage = await ctx.client.extendStorage(chain.input.address, await ctx.payer());
    if (storage.hash) ctx.say(receiptLine('storage extended', storage, ctx.client.net.name));
    if (ctx.flags.once) return ok && storage.ok ? 0 : 1;
    await pause(interval);
  }
}

async function takeOver(ctx: Context): Promise<number> {
  const key = ctx.secret('MORTMAIN_RECOVERY');
  if (!key) throw new UsageError('Set MORTMAIN_RECOVERY to the secret key the address was opened with as --exit-key.');
  const chain = await chainOf(ctx);
  const receipt = await recover(ctx.client, chain, key, await ctx.payer());
  ctx.say(receiptLine(`${key.publicKey()} now controls ${chain.input.address}`, receipt, ctx.client.net.name));
  ctx.result(receipt);
  return receipt.ok ? 0 : 1;
}

/** Follows a courier until the money has arrived somewhere. */
async function finish(ctx: Context, courier: Courier, payer: Keypair): Promise<number> {
  const { client, say } = ctx;
  const { address, asset, amount, exchange, wallet } = courier.input;
  const money = `${amountText(amount)} ${asset.isNative() ? 'XLM' : asset.code}`;
  const titles: Partial<Record<CourierState, string>> = {
    delivered: `${money} to ${exchange}`,
    'not delivered': `${money} to ${exchange}`,
    refunded: `returned to ${wallet}`,
    closed: 'courier deleted, reserve freed',
  };
  let last: CourierState | undefined;
  for (;;) {
    const { state, receipt } = await advance(client, courier, payer);
    if (receipt) say(receiptLine(titles[state] ?? state, receipt, client.net.name));
    else if (state !== last) say(`${state[0]!.toUpperCase()}${state.slice(1)}.`);
    if (state === 'not delivered') {
      say(`The exchange could not take it. The money goes back at ledger ${courier.refundOpensAt}.`);
    }
    last = state;
    if (state === 'delivered' || state === 'refunded' || state === 'closed') {
      const leftBehind = state !== 'closed' && !!courier.close && (await client.account(address)) !== undefined;
      if (leftBehind) say(`Run "mortmain resume" on this courier again later to free its reserve.`);
      ctx.result({ state, address, receipt, leftBehind });
      return state === 'refunded' ? 1 : 0;
    }
    await pause(3);
  }
}

async function send(ctx: Context): Promise<number> {
  const { client, flags, say } = ctx;
  const amount = parseAmount(required(flags.amount, '--amount'));
  if (amount === undefined) throw new UsageError(`"${flags.amount}" is not an amount.`);
  const exchange = required(flags.to, '--to');
  if (flags.memo && flags['memo-id']) throw new UsageError('Use either --memo or --memo-id.');
  // Few exchanges mark their account as needing a memo, so the network cannot warn about this.
  if (StrKey.isValidEd25519PublicKey(exchange) && !flags.memo && !flags['memo-id'] && !flags['no-memo']) {
    throw new UsageError('Most exchanges lose a payment without a memo. Give --memo or --memo-id, or --no-memo if yours shows none.');
  }
  const asset: Asset = parseAsset(client.net, flags.asset?.[0] ?? 'USDC');
  const memo: CourierInput['memo'] = flags.memo
    ? { type: 'text', value: flags.memo }
    : flags['memo-id'] ? { type: 'id', value: flags['memo-id'] } : undefined;
  const order = {
    wallet: required(flags.from, '--from'),
    exchange,
    asset,
    amount,
    ...(memo && { memo }),
  };
  if (!StrKey.isValidContract(order.exchange)) {
    const problems = await checkDestination(client, order);
    if (problems.length > 0) throw new Error(problems.join(' '));
  }

  const payer = await ctx.payer();
  const { courier, receipt } = await openCourier(client, { ...order, funder: payer });
  const { address } = courier.input;
  say(receiptLine('courier opened', receipt, client.net.name));
  if (!receipt.ok) return 1;
  const file = `courier-${address.slice(0, 8)}.json`;
  writeFileSync(file, `${courierToJson(courier)}\n`);
  say(`If this is interrupted, run: mortmain resume ${file}`);
  if (flags['from-payer']) {
    const pay = Operation.payment({ destination: address, asset, amount: amountText(amount) });
    say(receiptLine('payer filled the courier', await client.send(payer, [pay]), client.net.name));
  } else {
    say(`\nNow send exactly ${amountText(amount)} ${asset.isNative() ? 'XLM' : asset.code} from ${order.wallet} to\n${address}\n`);
  }
  return finish(ctx, courier, payer);
}

async function resume(ctx: Context): Promise<number> {
  const saved = readFileSync(required(ctx.target, 'The courier file'), 'utf8');
  return finish(ctx, courierFromJson(ctx.client.net, saved), await ctx.payer());
}

const COMMANDS: Record<string, (ctx: Context) => Promise<number>> = {
  new: open,
  audit: check,
  derive,
  renew: async (ctx) => ((await runRenewals(ctx, await chainOf(ctx))) ? 0 : 1),
  sweep: async (ctx) => ((await runSweeps(ctx, await chainOf(ctx))) ? 0 : 1),
  keep,
  recover: takeOver,
  send,
  resume,
};

/** Runs one command and returns the exit code. */
export async function run(
  argv: string[],
  io: { out: (text: string) => void; err: (text: string) => void; env: NodeJS.ProcessEnv },
): Promise<number> {
  try {
    let parsed;
    try {
      parsed = parseArgs({ args: argv, options: OPTIONS, allowPositionals: true });
    } catch (e) {
      throw new UsageError((e as Error).message);
    }
    const { values: flags, positionals: [name, target, ...extra] } = parsed;
    if (flags.help || !name) {
      io.out(HELP);
      return flags.help ? 0 : 2;
    }
    const command = Object.hasOwn(COMMANDS, name) ? COMMANDS[name] : undefined;
    if (!command) throw new UsageError(`There is no command "${name}".`);
    if (extra.length > 0) throw new UsageError(`Too many arguments: ${extra.join(' ')}`);
    if (flags.network !== 'testnet' && flags.network !== 'mainnet') {
      throw new UsageError(`"${flags.network}" is not a network. Use testnet or mainnet.`);
    }
    const net = flags.network === 'mainnet' ? MAINNET : TESTNET;
    if (!net.forwarder) throw new UsageError(`Mortmain is not deployed on ${net.name} yet.`);

    const client = new Client(net);
    const say = (line: string) => flags.json || io.out(`${line}\n`);
    let payer: Promise<Keypair> | undefined;
    const secret = (variable: string) => {
      const text = io.env[variable];
      if (text && !StrKey.isValidEd25519SecretSeed(text)) throw new UsageError(`${variable} is not a valid secret key.`);
      return text ? Keypair.fromSecret(text) : undefined;
    };
    const findPayer = async () => {
      const own = secret('MORTMAIN_PAYER');
      if (own) return own;
      if (net.name === 'mainnet') throw new UsageError('Set MORTMAIN_PAYER to a funded secret key.');
      say('No MORTMAIN_PAYER set: a free testnet account pays the fees.');
      return client.throwawayAccount();
    };
    return await command({
      client,
      flags,
      target,
      payer: () => (payer ??= findPayer()),
      secret,
      say,
      result: (value) => flags.json && io.out(`${toJson(value)}\n`),
    });
  } catch (e) {
    const wrongUse = e instanceof UsageError || e instanceof PlanError || e instanceof CourierError;
    io.err(`${(e as Error).message}\n${e instanceof UsageError ? 'Run mortmain --help for the commands.\n' : ''}`);
    return wrongUse ? 2 : 1;
  }
}
