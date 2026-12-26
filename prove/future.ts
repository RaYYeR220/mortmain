// Proves what happens when Stellar changes its own rules under addresses that already
// exist: a larger reserve, a shorter storage limit, contracts that were archived. No
// public network does that on request, so this starts a private one. Needs Docker.
// Exits 1 if a single claim does not hold.
import { Asset, Keypair, Operation } from '@stellar/stellar-sdk';
import {
  Client,
  audit,
  codeKey,
  instanceKey,
  missingReserve,
  openAddress,
  openCourier,
  readFacts,
  recover,
  refund,
  renew,
  sweepAll,
  type OpenedAddress,
} from 'mortmain-sdk';
import { createForwarder } from '../scripts/forwarder.js';
import { startNetwork, type PrivateNetwork } from './private-network.js';
import { Report, finish, runLanes } from './report.js';
import { makeWorld, type World } from './world.js';

/** The lowest limit the network's rules allow, 61 days. Today it is 180. */
const LOWEST_LIMIT = 1_054_080;
/** An entry nobody pays for is archived after this many ledgers, instead of 7 days on testnet and 120 on mainnet. */
const SOON = 40;
/** Ledgers take a second here. */
const SCHEDULE = { every: 30, life: 70, links: 20 };

const xlm = Asset.native();
const text = (stroops: bigint) => String(Number(stroops) / 1e7);
const pay = (to: string, asset: Asset, amount: string) => Operation.payment({ destination: to, asset, amount });
const reserveCheck = async (client: Client, address: string) =>
  (await audit(client, address)).checks.find((c) => c.id === 'reserve')?.status;

/** Everything new addresses rely on was archived, and the storage limit is a third of today's. */
async function storage(w: World): Promise<void> {
  const { client, dollar } = w;
  const lane = w.report.lane('storage');
  const [exchange, funder, wallet] = [w.person(), w.person(), w.newWallet()];
  const { entries, latestLedger } = await client.rpc.getLedgerEntries(
    instanceKey(client.net.forwarder), codeKey(client.net.wasmHash), instanceKey(dollar.contractId(client.net.passphrase)),
  );
  lane.same('forwarder, its code and the token are archived', 3, entries.filter((e) => e.liveUntilLedgerSeq! < latestLedger).length);
  const opened = await openAddress(client, { to: wallet, assets: [dollar], funder });
  if (!lane.works('address opened for 100 years, after restoring them', opened.receipts.at(-1)!.receipt)) return;
  const { address, chain } = opened;
  const { plan } = chain.input;
  const { allowances } = await readFacts(client, address);
  lane.same('the first renewal took the shortest of its four lifetimes', plan.start + plan.life / 4, allowances[plan.tokens[0]!]?.until);
  lane.works('exchange pays it', await client.send(exchange, [pay(address, dollar, '5')]));
  for (const { receipt } of await sweepAll(client, chain, exchange)) lane.works('delivered', receipt);
  lane.same('wallet holds', '5', text(await client.balance(wallet, dollar)));
  lane.works('storage extended as far as the new limit allows', await client.extendStorage(address, funder));
}

/** Validators raise the reserve every account has to keep, twice. */
function reserve({ setBaseReserve }: PrivateNetwork) {
  return async (w: World): Promise<void> => {
    const { client, dollar } = w;
    const lane = w.report.lane('reserve');
    const [donor, stranger] = [w.person(), w.person()];
    const open = (o: Partial<Parameters<typeof openAddress>[1]> = {}): Promise<OpenedAddress> =>
      openAddress(client, { to: w.newWallet(), assets: [dollar], funder: w.person(), schedule: SCHEDULE, ...o });
    const key = Keypair.random();
    const exit = { key: key.publicKey(), gap: SCHEDULE.life + 1 };
    const [used, idle, alone, owned] = await Promise.all([open(), open(), open(), open({ exit })]);
    if (!lane.same('four addresses opened, each with 6 XLM', true, [used, idle, alone, owned].every((o) => o.ok))) return;
    const xlmId = xlm.contractId(client.net.passphrase);
    const sender = w.newWallet();
    const { courier } = await openCourier(client, {
      funder: w.person(), wallet: sender, exchange: donor.publicKey(), asset: xlm, amount: 50_000_000n, refundAfter: 60,
    });
    await client.send(donor, [pay(courier.input.address, xlm, '5')]);

    await setBaseReserve(10_000_000n);
    lane.same('the reserve per entry doubles, the audit still agrees', 'pass', await reserveCheck(client, used.address));
    await client.send(donor, [pay(used.address, xlm, '2')]);
    lane.works('stranger delivers XLM that arrived', await client.sweep(used.address, xlmId, stranger));
    await w.untilLedger(alone.chain.links[1]!.opensAt);
    for (const [name, o] of Object.entries({ first: used, second: idle, third: alone })) {
      const renewed = await renew(client, o.chain, stranger);
      lane.same(`the ${name} address renews without any help`, true, renewed.length === 2 && renewed.every((r) => r.receipt.ok));
    }

    await setBaseReserve(13_000_000n);
    lane.same('the reserve rises again: the audit raises the alarm', 'fail', await reserveCheck(client, idle.address));
    await client.send(donor, [pay(used.address, xlm, '2')]);
    const greedy = await client.sweep(used.address, xlmId, stranger, { leave: 0n });
    // Dry runs assume the old reserve, so this one is refused by the network itself.
    lane.refused('stranger takes out the XLM the next renewal needs', 'invoke_host_function_trapped', greedy);
    for (const { receipt } of await sweepAll(client, used.chain, stranger)) lane.works('an honest delivery leaves enough behind', receipt);

    await w.untilLedger(alone.chain.links[2]!.opensAt);
    const renewed = await renew(client, used.chain, stranger);
    lane.same('so that address renews', true, renewed.length === 2 && renewed.every((r) => r.receipt.ok));
    const [refused] = await renew(client, idle.chain, stranger);
    lane.refused('the second has too little, and the keeper does not waste its renewal', 'low_reserve', refused!.receipt);
    const missing = await missingReserve(client, idle.chain);
    lane.same('it says how much is missing', '0.5', text(missing));
    await client.send(donor, [pay(idle.address, xlm, text(missing))]);
    const helped = await renew(client, idle.chain, stranger);
    lane.same('with that, it renews', true, helped.length === 2 && helped.every((r) => r.receipt.ok));
    lane.same('and the audit goes back to a note', 'warn', await reserveCheck(client, idle.address));
    const wasted = await client.sponsor(alone.chain.links[2]!.signerTx!, stranger);
    lane.refused('(known limit) a stranger wastes the renewal of the third, which nobody helped', 'set_options_low_reserve', wasted);
    lane.same('the audit says so', 'broken', (await audit(client, alone.address)).verdict);

    await w.untilLedger(owned.receipts.at(-1)!.receipt.ledger! + exit.gap);
    lane.refused('a recovery key with too little XLM would lock the address, so it is not used', 'low_reserve', await recover(client, owned.chain, key, stranger));
    await client.send(donor, [pay(owned.address, xlm, text(await missingReserve(client, owned.chain)))]);
    lane.works('with the missing XLM it takes over', await recover(client, owned.chain, key, stranger));

    await w.untilLedger(courier.refundOpensAt);
    lane.works('a courier opened before all this still returns its XLM, all but the larger reserve', await refund(client, courier, stranger));
    lane.same('new addresses plan with the new reserve', '15.6', text((await open()).chain.input.plan.floor));
  };
}

const report = new Report();
console.log('Starting a private Stellar network in Docker. This takes a minute or two.\n');
const network = await startNetwork({ max_entry_ttl: LOWEST_LIMIT, min_persistent_ttl: SOON });
try {
  const client = new Client(network.net);
  const deployer = await client.throwawayAccount();
  network.net.forwarder = await createForwarder(client, deployer);
  await client.deployAsset(xlm, deployer);
  const world = await makeWorld(client, report, 'there is none on a private network');
  const deployed = await client.latestLedger();
  await world.untilLedger(deployed + SOON + 1);
  await runLanes(world, { storage });
  await runLanes(world, { reserve: reserve(network) });
} finally {
  await network.stop();
}
const name = process.argv.includes('--save') ? 'future' : 'last-future-run';
finish(report, new URL(`../proof/${name}.json`, import.meta.url), { network: 'private', wasmHash: network.net.wasmHash });
