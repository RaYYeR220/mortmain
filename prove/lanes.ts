import { Account, Address, Asset, Keypair, Operation, TransactionBuilder, nativeToScVal, rpc, type xdr } from '@stellar/stellar-sdk';
import {
  audit,
  buildArmTx,
  checkCourier,
  checkDestination,
  deliver,
  floorFor,
  judge,
  loadChain,
  newPlan,
  openAddress,
  openCourier,
  planToScVal,
  readFacts,
  recover,
  refund,
  renew,
  sweepAll,
  type Client,
  type OpenedAddress,
  type Receipt,
} from 'mortmain-sdk';
import { createPasskeyWallet } from './passkey.js';
import type { World } from './world.js';

/** Compressed schedule, so that missed renewals happen within a minute. The logic is the same. */
const FAST = { every: 4, life: 9, links: 5 };
const FIVE = 50_000_000n;

const pay = (to: string, asset: Asset, amount: string) => Operation.payment({ destination: to, asset, amount });
const text = (stroops: bigint) => String(Number(stroops) / 1e7);
const lastReceipt = (opened: OpenedAddress) => opened.receipts.at(-1)!.receipt;

/** Does something in the name of `address`, signed with `key`. */
async function actAs(client: Client, address: string, key: Keypair, op: xdr.Operation): Promise<Receipt> {
  const { sequence } = (await client.account(address))!;
  let tx = new TransactionBuilder(new Account(address, String(sequence)), {
    fee: '100000',
    networkPassphrase: client.net.passphrase,
  }).addOperation(op).setTimeout(60).build();
  if (tx.operations[0]!.type === 'invokeHostFunction') {
    // Complete in every way but the signature, so that nothing else can be the reason.
    const simulated = await client.rpc.simulateTransaction(tx);
    if (rpc.Api.isSimulationError(simulated)) throw new Error(simulated.error);
    tx = rpc.assembleTransaction(tx, simulated).build();
  }
  tx.sign(key);
  return client.submit(tx);
}

/** Signs with the address's own key, the one that should be worthless. */
const withDeadKey = (client: Client, o: OpenedAddress, op: xdr.Operation) =>
  actAs(client, o.address, Keypair.fromSecret(o.deadKey), op);

/** An exchange pays a wallet that does not exist yet, renewals are missed, nothing is lost. */
export async function receive(w: World): Promise<void> {
  const { client, dollar } = w;
  const lane = w.report.lane('receive');
  const [exchange, stranger, wallet] = [w.person(), w.person(), w.newWallet()];
  const opened = await openAddress(client, { to: wallet, assets: [dollar, Asset.native()], funder: w.person(), schedule: FAST });
  if (!lane.works('address opened, key dead from the start', opened.receipts[0]!.receipt)) return;
  const { address, chain } = opened;
  const { plan } = chain.input;

  lane.works('exchange pays it like any account', await client.send(exchange, [pay(address, dollar, '5')]));
  const [first] = await sweepAll(client, chain, stranger);
  if (first) lane.works('stranger delivers it to a wallet that is not deployed yet', first.receipt);
  lane.same('wallet holds', '5', text(await client.balance(wallet, dollar)));
  lane.same('stranger still has', '20', text(await client.balance(stranger.publicKey(), dollar)));

  await w.untilLedger(plan.start + plan.life + 1);
  lane.works('exchange pays again after the permission ran out', await client.send(exchange, [pay(address, dollar, '5'), pay(address, Asset.native(), '3')]));
  lane.same('money waits on the address', '5', text(await client.balance(address, dollar)));
  const renewed = await renew(client, chain, stranger);
  lane.same('stranger catches up on missed renewals', true, renewed.length >= 3 && renewed.every((r) => r.receipt.ok), renewed.at(-1)?.receipt);
  for (const { receipt } of await sweepAll(client, chain, stranger)) lane.works('delivered after catching up', receipt);
  lane.same('wallet holds', '10', text(await client.balance(wallet, dollar)));
  lane.same('XLM reserve is untouched', text(floorFor(1)), text(await client.balance(address, Asset.native())));
}

/** Renewals written for longer than the network allows, as if its limit had been lowered since. */
export async function lowered(w: World): Promise<void> {
  const { client, dollar } = w;
  const lane = w.report.lane('limit');
  const [anyone, wallet] = [w.person(), w.newWallet()];
  const life = 3_500_000;
  const opened = await openAddress(client, { to: wallet, assets: [dollar], funder: anyone, schedule: { every: 1_000_000, life, links: 2 } });
  if (!lane.works('address opened with renewals 200 days long, 180 are allowed', lastReceipt(opened))) return;
  const { address, chain } = opened;
  const { plan } = chain.input;
  const { allowances } = await readFacts(client, address);
  lane.same('the first renewal took its next shorter lifetime', String(plan.start + life - life / 4), String(allowances[plan.tokens[0]!]?.until));
  lane.works('somebody pays it', await client.send(anyone, [pay(address, dollar, '5')]));
  for (const { receipt } of await sweepAll(client, chain, anyone)) lane.works('delivered', receipt);
  lane.same('wallet holds', '5', text(await client.balance(wallet, dollar)));
  const hopeless = buildArmTx(chain.input, { sequence: plan.base + 2n, opensAt: plan.start, until: plan.start + 3 * life });
  lane.same('a renewal that cannot work is caught before it is spent', 'allowance_error', await client.rehearse(hopeless));
}

/** Everything here has to be refused, on an address with the real 100-year schedule. */
export async function attack(w: World): Promise<void> {
  const { client, dollar } = w;
  const { net } = client;
  const lane = w.report.lane('attack');
  const [thief, wallet] = [w.person(), w.newWallet()];
  const opened = await openAddress(client, { to: wallet, assets: [dollar, Asset.native()], funder: w.person() });
  if (!lane.works('address opened for 100 years', lastReceipt(opened))) return;
  const { address, chain } = opened;
  await client.send(w.person(), [pay(address, dollar, '5')]);

  const dollarId = dollar.contractId(net.passphrase);
  const me = new Address(address).toScVal();
  const approveThief = Operation.invokeContractFunction({
    contract: dollarId,
    function: 'approve',
    args: [me, new Address(thief.publicKey()).toScVal(), nativeToScVal(FIVE, { type: 'i128' }), nativeToScVal(chain.input.plan.start + 9_000, { type: 'u32' })],
  });
  const theft = 'tx_bad_auth';
  lane.refused('take the money with the real private key', theft, await withDeadKey(client, opened, pay(thief.publicKey(), dollar, '5')));
  lane.refused('give the key its power back', theft, await withDeadKey(client, opened, Operation.setOptions({ masterWeight: 1 })));
  lane.refused('approve a thief on the token contract', theft, await withDeadKey(client, opened, approveThief));
  lane.refused('delete the account', theft, await withDeadKey(client, opened, Operation.accountMerge({ destination: thief.publicKey() })));

  const [first, second] = chain.links;
  lane.refused('run the next renewal 80 days early', 'tx_too_early', await client.sponsor(second!.signerTx!, thief));
  lane.refused('replay the first renewal', 'tx_bad_seq', await client.sponsor(first!.armTx, thief));

  // The thief's own account can use the forwarder, but only for itself, and only once.
  const own = (to: string) => ({ ...newPlan({ net, latestLedger: chain.input.plan.start, to, assets: [Asset.native()] }) });
  const arm = (to: string) =>
    client.invoke(thief, net.forwarder, 'arm', [
      new Address(thief.publicKey()).toScVal(), planToScVal(own(to)), nativeToScVal(chain.input.plan.start + 9_000, { type: 'u32' }),
    ]);
  lane.works('(control) an account can bind itself once', await arm(wallet));
  lane.refused('point a bound account to another wallet', 'plan_mismatch', await arm(w.newWallet()));
  lane.refused('deliver a token the address never accepted', 'token_not_listed', await client.sweep(thief.publicKey(), dollarId, thief));

  lane.same('money is still there', '5', text(await client.balance(address, dollar)));
  const sound = await audit(client, address);
  lane.same('audit of this address', 'sound', sound.verdict);

  const facts = await readFacts(client, address);
  facts.plan!.plan.start += 1;
  lane.same('audit when one number of the plan is changed', 'broken', judge(net, facts).verdict);
}

/** A creator uses the key first, hides a permission, then stages a clean birth. */
export async function reborn(w: World): Promise<void> {
  const { client } = w;
  const lane = w.report.lane('reborn');
  const [creator, thief, wallet, key] = [w.person(), w.person(), w.newWallet(), Keypair.random()];
  const address = key.publicKey();
  const xlm = Asset.native().contractId(client.net.passphrase);
  const args = (...rest: xdr.ScVal[]) => rest;
  const i128 = (n: bigint) => nativeToScVal(n, { type: 'i128' });

  await client.send(creator, [Operation.createAccount({ destination: address, startingBalance: '5' })]);
  await client.invoke(key, xlm, 'approve', args(
    new Address(address).toScVal(), new Address(thief.publicKey()).toScVal(), i128(10n ** 12n),
    nativeToScVal((await client.latestLedger()) + 100_000, { type: 'u32' }),
  ));
  await client.send(key, [Operation.accountMerge({ destination: creator.publicKey() })]);

  const opened = await openAddress(client, { to: wallet, assets: [Asset.native()], funder: creator, key });
  await client.send(creator, [pay(address, Asset.native(), '10')]);
  const stolen = await client.invoke(thief, xlm, 'transfer_from', args(
    new Address(thief.publicKey()).toScVal(), new Address(address).toScVal(), new Address(thief.publicKey()).toScVal(), i128(100_000_000n),
  ));
  lane.works('(known attack) a dishonest creator can steal like this', stolen);
  const report = await audit(client, opened.address);
  lane.same('the audit refuses that address', 'broken', report.verdict);
  lane.same('and names the reason', 'born-clean', report.checks.filter((c) => c.status === 'fail').map((c) => c.id).join());
}

/** The whole story: exchange, address, real passkey wallet, courier, and back to the exchange. */
export async function roundTrip(w: World): Promise<void> {
  const { client, dollar } = w;
  const lane = w.report.lane('trip');
  const [exchange, funder, helper, stranger] = [w.person(), w.person(), w.person(), w.person()];
  const wallet = await createPasskeyWallet(client, funder);
  if (!lane.works('passkey wallet created (OpenZeppelin smart account)', wallet.deployed)) return;

  // The way out is prepared at the same time as the way in, only to save half a minute.
  const order = { exchange: exchange.publicKey(), asset: dollar, amount: FIVE, memo: { type: 'text', value: '1048576' } as const };
  const [opened, { courier, receipt }] = await Promise.all([
    openAddress(client, { to: wallet.address, assets: [dollar], funder }),
    openCourier(client, { ...order, wallet: wallet.address, funder: helper }),
  ]);
  if (!lane.works('deposit address opened for it', lastReceipt(opened))) return;
  lane.works('exchange withdraws to the deposit address', await client.send(exchange, [pay(opened.address, dollar, '5')]));
  for (const { receipt: swept } of await sweepAll(client, opened.chain, stranger)) lane.works('stranger delivers it', swept);
  lane.same('passkey wallet holds', '5', text(await client.balance(wallet.address, dollar)));

  if (!lane.works('courier opened, key dead from the start', receipt)) return;
  const { address } = courier.input;
  lane.same('the wallet checks the courier before paying it', 'pass', (await checkCourier(client, courier)).status);
  lane.works('passkey signs, wallet pays the courier', await wallet.pay(address, dollar, 5));
  await w.untilLedger(courier.opensAt);
  lane.works('courier pays the exchange, with the memo', await deliver(client, courier, stranger));
  lane.same('exchange has its money back', '20', text(await client.balance(exchange.publicKey(), dollar)));
  lane.same('courier still exists', false, (await client.account(address)) !== undefined);
}

/** The exchange cannot take the money, so it goes back to the wallet. */
export async function sendBack(w: World): Promise<void> {
  const { client, dollar, poorExchange } = w;
  const lane = w.report.lane('refund');
  const [funder, wallet] = [w.person(), w.newWallet()];
  const order = { exchange: poorExchange.publicKey(), asset: dollar, amount: FIVE };
  lane.same('the check before sending warns', `That address does not accept ${dollar.code}.`, (await checkDestination(client, order)).join(' '));
  const { courier } = await openCourier(client, { ...order, wallet, funder, refundAfter: 9, closeAfter: 3 });
  const { address } = courier.input;
  await client.send(funder, [pay(address, dollar, '5')]);
  await w.untilLedger(courier.opensAt);
  lane.refused('delivery to an exchange that cannot take it', 'payment_no_trust', await deliver(client, courier, funder));
  await w.untilLedger(courier.refundOpensAt);
  lane.works('money goes back to the wallet', await refund(client, courier, funder));
  lane.same('wallet holds', '5', text(await client.balance(wallet, dollar)));
  await w.untilLedger(courier.closeOpensAt);
  lane.works('courier deletes itself and frees its reserve', await client.sponsor(courier.close!, funder));
}

/** Somebody leaves a speck of the token on the courier, which blocks closing it. */
export async function dust(w: World): Promise<void> {
  const { client, dollar } = w;
  const lane = w.report.lane('dust');
  const [funder, exchange, vandal, wallet] = [w.person(), w.person(), w.person(), w.newWallet()];
  const order = { exchange: exchange.publicKey(), asset: dollar, amount: FIVE };
  const { courier } = await openCourier(client, { ...order, wallet, funder, refundAfter: 9, closeAfter: 1 });
  const { address } = courier.input;
  await Promise.all([
    client.send(funder, [pay(address, dollar, '5')]),
    client.send(vandal, [pay(address, dollar, '0.0000001')]),
  ]);
  await w.untilLedger(courier.opensAt);
  lane.works('a stranger cannot block a delivery with a speck of dust', await deliver(client, courier, funder));
  await w.untilLedger(courier.closeOpensAt);
  lane.refused('close the courier before the refund ran', 'tx_bad_seq', await client.sponsor(courier.close!, vandal));
  lane.works('refund clears the dust', await refund(client, courier, funder));
  lane.works('then the courier can delete itself', await client.sponsor(courier.close!, funder));
}

/** The optional recovery key: only after a long silence, and only for whoever holds it. */
export async function recovery(w: World): Promise<void> {
  const { client, poorExchange: stranger } = w;
  const lane = w.report.lane('recover');
  const [owner, key] = [w.person(), Keypair.random()];
  const exit = { key: key.publicKey(), gap: FAST.life + 1 };
  const opened = await openAddress(client, { to: w.newWallet(), assets: [], funder: owner, schedule: FAST, exit });
  if (!lane.works('address opened with a recovery key', lastReceipt(opened))) return;
  const { address, chain } = opened;
  const report = await audit(client, address);
  lane.same('the audit warns about it', 'warn', report.checks.find((c) => c.id === 'recovery-exit')?.status);
  lane.refused('use the key while the address is in service', 'tx_bad_min_seq_age_or_gap', await recover(client, chain, key, owner));
  await w.untilLedger(lastReceipt(opened).ledger! + exit.gap);
  lane.refused('a stranger triggers the recovery', 'tx_bad_auth', await client.sponsor(chain.exitTx!, stranger));
  lane.works('the key takes over after a long silence', await recover(client, chain, key, owner));
  lane.works('and can move the money', await actAs(client, address, key, pay(owner.publicKey(), Asset.native(), '1')));
}

/** Anybody can rebuild the chain from the address alone. */
export async function rebuild(w: World): Promise<void> {
  const { client, dollar } = w;
  const lane = w.report.lane('rebuild');
  const opened = await openAddress(client, { to: w.newWallet(), assets: [dollar], funder: w.person() });
  const again = await loadChain(client, opened.address);
  lane.same('456 renewals recomputed from on-chain data alone', opened.chain.digest, again?.digest ?? 'nothing');
}
