import { readFileSync, rmSync, writeFileSync } from 'node:fs';
import { parseArgs, type ParseArgsConfig } from 'node:util';
import { Asset, Keypair, Operation, StrKey } from '@stellar/stellar-sdk';
import {
  Client,
  CourierError,
  MAINNET,
  PlanError,
  TESTNET,
  advance,
  assetToString,
  audit,
  chainFromJson,
  chainToJson,
  checkDestination,
  courierFromJson,
  courierOutcome,
  courierToJson,
  hashOf,
  loadChain,
  missingReserve,
  openAddress,
  openCourier,
  parseAsset,
  recover,
  recoveryOpensAt,
  renew,
  sweepAll,
  toDecimal,
  type AuditReport,
  type Chain,
  type Courier,
  type CourierInput,
  type CourierState,
  type Plan,
} from 'mortmain-sdk';
import { parseAmount, receiptLine, reportLines, toJson, toJsonLine } from './output.js';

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
      --at-least N           Smallest amount worth a delivery (default: 0.01). A
                             delivery costs 0.01 XLM, sending you dust costs nothing
  recover G...             Take over an idle address with its recovery key, which is
                           read from MORTMAIN_RECOVERY. Ends the renewals for good
  send --to G... --from C... --amount N
                           Pay an exchange from a contract wallet
      --asset ASSET          Default: USDC
      --memo TEXT, --memo-id N, --no-memo
                             What the exchange shows next to its address
      --from-payer           The payer brings the money, not the wallet
  resume FILE              Finish a "new" or "send" that was interrupted

  --network testnet|mainnet  Default: testnet
  --json                     Machine-readable output. "keep", "send" and "resume" print
                             one JSON object per line

ASSET is XLM, USDC or CODE:ISSUER. Fees and reserves are paid by the secret key in
MORTMAIN_PAYER. On testnet, a free throwaway account is used without it.
Exit codes: 0 done, 1 refused or broken, 2 wrong usage. "send" is done when the
exchange has the money, not when it came back.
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
  'at-least': { type: 'string', default: '0.01' },
} as const satisfies ParseArgsConfig['options'];

type Option = keyof typeof OPTIONS;
const EVERYWHERE: Option[] = ['network', 'json', 'help'];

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
  /** Prints one line for programs, for commands that take a while; silent without --json. */
  event: (value: unknown) => void;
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

/** Never says "only" without naming the key that could change it. */
const whereTo = ({ to, exit }: Plan) => `delivers only to ${to}${exit ? `, unless the recovery key ${exit.key} takes over after ${exit.gap} ledgers without a renewal` : ''}`;

async function open(ctx: Context): Promise<number> {
  const { client, flags, say } = ctx;
  const to = required(flags.to, '--to');
  const assets = (flags.asset ?? ['USDC']).map((a) => parseAsset(client.net, a));
  const [exitKey, exitGap] = [flags['exit-key'], flags['exit-gap']];
  if (exitGap && !exitKey) throw new UsageError('--exit-gap needs --exit-key. An address opened without that key can never get one.');
  const exit = exitKey && { key: exitKey, gap: wholeNumber(required(exitGap, '--exit-gap'), '--exit-gap') };

  let file = '';
  const labels = { born: 'born without a usable key', armed: 'first renewal' };
  const opened = await openAddress(client, {
    to,
    assets,
    funder: await ctx.payer(),
    ...(exit && { exit }),
    onPlanned: (chain) => {
      file = `address-${chain.input.address.slice(0, 8)}.json`;
      writeFileSync(file, `${chainToJson(chain, client.net)}\n`);
    },
    onStep: (step, receipt) => say(receiptLine(labels[step], receipt, client.net.name)),
  });
  const names = [...new Set([...assets, Asset.native()].map((a) => (a.isNative() ? 'XLM' : a.code)))].join(', ');
  if (opened.ok) {
    rmSync(file);
    say(`\n${opened.address}\nAccepts ${names} and ${whereTo(opened.chain.input.plan)}.`);
  } else {
    say(`\n${opened.address} is not ready. Do not send money to it yet.\nTo finish it, run: mortmain resume ${file}`);
  }
  const deadKey = flags['show-dead-key'] ? { deadKey: opened.deadKey } : {};
  if (deadKey.deadKey) say(`Its key, which has no power: ${opened.deadKey}`);
  const { ok, address, chain, receipts } = opened;
  ctx.result({ ok, address, wallet: to, digest: chain.digest, receipts, ...deadKey, ...(!ok && { file }) });
  return ok ? 0 : 1;
}

/**
 * Runs the first renewal of an address whose opening stopped halfway. The file may come
 * from anybody, so the address is called open only after a full audit.
 */
async function finishOpening(ctx: Context, chain: Chain, file: string): Promise<number> {
  const { client, say } = ctx;
  const { address, plan } = chain.input;
  const [account, bound] = await Promise.all([client.account(address), client.boundPlan(address)]);
  if (!account) {
    say(`${address} was never opened, and nothing was paid for it. Delete ${file} and run "mortmain new" again.`);
    ctx.event({ ok: false, address, state: 'never opened' });
    return 1;
  }
  if (bound && (await loadChain(client, address))?.digest !== chain.digest) {
    throw new Error(`${address} is open, but not with the plan in ${file}. See where it delivers to: mortmain audit ${address}`);
  }
  if (!bound && !(await client.areStellarAssets(plan.tokens))) {
    throw new Error(`${file} lists a token that is not a built-in Stellar asset. Nothing was paid for it.`);
  }
  const done = bound ? [] : await renew(client, chain, await ctx.payer());
  for (const { receipt } of done) say(receiptLine('first renewal', receipt, client.net.name));
  const ok = !!bound || (done.length > 0 && done.every(({ receipt }) => receipt.ok));
  const receipts = done.map((d) => d.receipt);
  if (!ok) {
    ctx.event({ ok, address, state: 'not ready', receipts });
    return 1;
  }
  const report = await audit(client, address);
  const safe = passed(report);
  ctx.event({ ok: safe, address, wallet: plan.to, ...(plan.exit && { recoveryKey: plan.exit.key }), state: safe ? 'open' : 'not safe', receipts, audit: report });
  say('');
  reportLines(report).forEach(say);
  if (!safe) return 1;
  rmSync(file);
  say(`\n${address}\nIs open and ${whereTo(plan)}.`);
  return 0;
}

const passed = ({ verdict }: AuditReport) => verdict === 'sound' || verdict === 'warning';

async function check(ctx: Context): Promise<number> {
  const report = await audit(ctx.client, classicAddress(ctx));
  reportLines(report).forEach(ctx.say);
  ctx.result(report);
  return passed(report) ? 0 : 1;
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

async function runRenewals(ctx: Context, chain: Chain) {
  const done = await renew(ctx.client, chain, await ctx.payer());
  for (const { step, receipt } of done) {
    ctx.say(receiptLine(`link ${step.link} ${step.kind === 'arm' ? 'renewed' : 'unlocked'}`, receipt, ctx.client.net.name));
  }
  if (done.length === 0) ctx.say('Nothing to renew yet.');
  // Said long before a renewal is due, because once it opens a stranger can waste it.
  const missingXlm = toDecimal(await missingReserve(ctx.client, chain));
  if (missingXlm !== '0') {
    ctx.say(`The network now asks accounts to hold more XLM. Send ${missingXlm} XLM to the address, or its next renewal will fail and be its last.`);
  }
  return {
    ok: done.every((d) => d.receipt.ok) && missingXlm === '0',
    renewals: done.map(({ step, receipt }) => ({ link: step.link, kind: step.kind, ...receipt })),
    missingXlm,
  };
}

async function runSweeps(ctx: Context, chain: Chain, atLeast = 1n) {
  const done = await sweepAll(ctx.client, chain, await ctx.payer(), { atLeast });
  const name = assetNames(ctx, chain);
  for (const { step: token, receipt } of done) {
    const amount = receipt.ok ? `${toDecimal(receipt.returnValue as bigint)} ` : '';
    ctx.say(receiptLine(`${amount}${name(token)} to ${chain.input.plan.to}`, receipt, ctx.client.net.name));
  }
  if (done.length === 0) ctx.say('Nothing to deliver.');
  return { ok: done.every((d) => d.receipt.ok), deliveries: done.map(({ step, receipt }) => ({ token: step, ...receipt })) };
}

async function renewOnce(ctx: Context): Promise<number> {
  const { ok, ...result } = await runRenewals(ctx, await chainOf(ctx));
  ctx.result(result);
  return ok ? 0 : 1;
}

async function sweepOnce(ctx: Context): Promise<number> {
  const { ok, ...result } = await runSweeps(ctx, await chainOf(ctx));
  ctx.result(result);
  return ok ? 0 : 1;
}

async function keep(ctx: Context): Promise<number> {
  const interval = wholeNumber(ctx.flags.interval, '--interval');
  const atLeast = parseAmount(ctx.flags['at-least']);
  if (atLeast === undefined) throw new UsageError(`"${ctx.flags['at-least']}" is not an amount.`);
  const chain = await chainOf(ctx);
  const payer = await ctx.payer();
  let before: string[] = [];
  for (;;) {
    // What was already said in the last round is not news.
    const lines: string[] = [];
    const say = (line: string) => {
      lines.push(line);
      if (!before.includes(line)) ctx.say(line);
    };
    const quiet = { ...ctx, say };
    try {
      // Storage goes first: nothing else works on archived entries.
      const storage = await ctx.client.extendStorage(chain.input.address, payer);
      if (storage.hash || !storage.ok) say(receiptLine('storage extended', storage, ctx.client.net.name));
      const renewed = await runRenewals(quiet, chain);
      const swept = await runSweeps(quiet, chain, atLeast);
      const ok = storage.ok && renewed.ok && swept.ok;
      ctx.event({ ok, storage, renewals: renewed.renewals, missingXlm: renewed.missingXlm, deliveries: swept.deliveries });
      if (ctx.flags.once) return ok ? 0 : 1;
    } catch (e) {
      if (ctx.flags.once) throw e;
      // A server that does not answer now may answer in a minute. The address needs a keeper that is still there.
      say(`This round stopped early: ${(e as Error).message.replace(/\.$/, '')}. The next one is in ${interval} seconds.`);
      ctx.event({ ok: false, error: (e as Error).message });
    }
    before = lines;
    await pause(interval);
  }
}

async function takeOver(ctx: Context): Promise<number> {
  const key = ctx.secret('MORTMAIN_RECOVERY');
  if (!key) throw new UsageError('Set MORTMAIN_RECOVERY to the secret key the address was opened with as --exit-key.');
  const chain = await chainOf(ctx);
  const { address } = chain.input;
  const receipt = await recover(ctx.client, chain, key, await ctx.payer());
  if (receipt.ok) {
    ctx.say(receiptLine(`${key.publicKey()} now controls ${address}`, receipt, ctx.client.net.name));
  } else {
    ctx.say(receiptLine('take over', receipt, ctx.client.net.name));
    if (receipt.code === 'low_reserve') {
      ctx.say(`Nothing was used up. Send ${toDecimal(await missingReserve(ctx.client, chain))} XLM to ${address}, then try again.`);
    }
    if (receipt.code === 'tx_bad_min_seq_age_or_gap') {
      ctx.say(`The key works from ledger ${await recoveryOpensAt(ctx.client, chain)} on, if nobody renews the address before.`);
    }
  }
  ctx.result(receipt);
  return receipt.ok ? 0 : 1;
}

const ENDS: CourierState[] = ['delivered', 'refunded', 'waiting to close', 'closed', 'gone', 'stuck'];

/** Follows a courier until the money has arrived somewhere. */
async function finish(ctx: Context, courier: Courier, payer: Keypair): Promise<number> {
  const { client, say, event } = ctx;
  const { address, asset, amount, exchange, wallet } = courier.input;
  const money = `${toDecimal(amount)} ${asset.isNative() ? 'XLM' : asset.code}`;
  const what: Partial<Record<CourierState, string>> = {
    'waiting to leave': `${money} to ${exchange}`,
    delivered: `${money} to ${exchange}`,
    'not delivered': `${money} to ${exchange}`,
    'waiting to refund': `return to ${wallet}`,
    refunded: `returned to ${wallet}`,
    closed: 'courier deleted, reserve freed',
  };
  let last = '';
  for (let lost = 0; ; ) {
    let state: CourierState;
    try {
      const step = await advance(client, courier, payer);
      const { receipt } = step;
      ({ state } = step);
      const news = `${state} ${receipt?.code}`;
      if (news !== last) {
        event({ state, ...(receipt && { receipt }) });
        say(receipt ? receiptLine(what[state] ?? state, receipt, client.net.name) : state === 'gone' ? 'The courier no longer exists.' : `${state[0]!.toUpperCase()}${state.slice(1)}.`);
        if (state === 'not delivered') say(`The exchange could not take it. The money goes back at ledger ${courier.refundOpensAt}.`);
        else if (receipt && !receipt.ok && !receipt.ledger && state !== 'stuck') say('Nothing was used up and the money has not moved. Trying again.');
      }
      last = news;
      lost = 0;
    } catch (e) {
      if (++lost === 20) throw e;
      await pause(3);
      continue;
    }
    if (!ENDS.includes(state)) {
      await pause(3);
      continue;
    }

    // Any stranger can take these steps too, so only the history knows who got the money.
    const outcome = state === 'delivered' ? 'delivered' : state === 'stuck' ? 'stuck' : await courierOutcome(client, courier);
    if (outcome === 'stuck') say(`The refund can no longer work, so what is left on ${address} is locked in.`);
    else if (state !== 'delivered') {
      say({ delivered: `The exchange was paid.`, returned: `The money went back to ${wallet}.`, unknown: 'The history server does not say how it ended.' }[outcome]);
    }
    const leftBehind = !['closed', 'gone', 'stuck'].includes(state) && !!courier.close && (await client.account(address)) !== undefined;
    if (leftBehind) say(`Run "mortmain resume" on this courier again after ledger ${courier.closeOpensAt} to free its reserve.`);
    event({ done: true, outcome, address, leftBehind });
    return outcome === 'delivered' ? 0 : 1;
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
  if (!receipt.ok) {
    ctx.event({ state: 'not opened', address, receipt });
    return 1;
  }
  const file = `courier-${address.slice(0, 8)}.json`;
  writeFileSync(file, `${courierToJson(courier)}\n`);
  say(`If this is interrupted, run: mortmain resume ${file}`);
  const money = `${toDecimal(amount)} ${asset.isNative() ? 'XLM' : asset.code}`;
  ctx.event({ state: 'opened', address, file, pay: { from: order.wallet, to: address, asset: assetToString(asset), amount: toDecimal(amount) }, receipt });
  if (flags['from-payer']) {
    const pay = Operation.payment({ destination: address, asset, amount: toDecimal(amount) });
    const filled = await client.send(payer, [pay]);
    say(receiptLine('payer filled the courier', filled, client.net.name));
    ctx.event({ state: 'filled', receipt: filled });
    if (!filled.ok) return 1;
  } else {
    say(`\nNow send exactly ${money} from ${order.wallet} to\n${address}\n`);
  }
  return finish(ctx, courier, payer);
}

async function resume(ctx: Context): Promise<number> {
  const file = required(ctx.target, 'The file that "new" or "send" has written');
  const saved = readFileSync(file, 'utf8');
  const { net } = ctx.client;
  if ('plan' in JSON.parse(saved)) return finishOpening(ctx, chainFromJson(net, saved), file);
  return finish(ctx, courierFromJson(net, saved), await ctx.payer());
}

/** Every command with the options it understands. */
const COMMANDS: Record<string, [run: (ctx: Context) => Promise<number>, ...options: Option[]]> = {
  new: [open, 'to', 'asset', 'exit-key', 'exit-gap', 'show-dead-key'],
  audit: [check],
  derive: [derive],
  renew: [renewOnce],
  sweep: [sweepOnce],
  keep: [keep, 'once', 'interval', 'at-least'],
  recover: [takeOver],
  send: [send, 'to', 'from', 'asset', 'amount', 'memo', 'memo-id', 'no-memo', 'from-payer'],
  resume: [resume],
};

/** Runs one command and returns the exit code. */
export async function run(
  argv: string[],
  io: { out: (text: string) => void; err: (text: string) => void; env: NodeJS.ProcessEnv },
): Promise<number> {
  try {
    let parsed;
    try {
      parsed = parseArgs({ args: argv, options: OPTIONS, allowPositionals: true, tokens: true });
    } catch (e) {
      throw new UsageError((e as Error).message);
    }
    const { values: flags, tokens, positionals: [name, target, ...extra] } = parsed;
    if (flags.help || !name) {
      io.out(HELP);
      return flags.help ? 0 : 2;
    }
    const command = Object.hasOwn(COMMANDS, name) ? COMMANDS[name] : undefined;
    if (!command) throw new UsageError(`There is no command "${name}".`);
    const [work, ...own] = command;
    for (const token of tokens) {
      if (token.kind === 'option' && ![...EVERYWHERE, ...own].includes(token.name as Option)) {
        throw new UsageError(`"${name}" has no option --${token.name}.`);
      }
    }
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
    return await work({
      client,
      flags,
      target,
      payer: () =>
        (payer ??= findPayer().catch((e: unknown) => {
          payer = undefined;
          throw e;
        })),
      secret,
      say,
      result: (value) => flags.json && io.out(`${toJson(value)}\n`),
      event: (value) => flags.json && io.out(`${toJsonLine(value)}\n`),
    });
  } catch (e) {
    const wrongUse = e instanceof UsageError || e instanceof PlanError || e instanceof CourierError;
    io.err(`${(e as Error).message}\n${e instanceof UsageError ? 'Run mortmain --help for the commands.\n' : ''}`);
    return wrongUse ? 2 : 1;
  }
}
