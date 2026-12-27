// Opens one address on the real 100-year schedule for a real passkey wallet and sends the same
// dollars all the way round: to the address, to the wallet, and out again with a memo. Then
// leaves them on the address and prints its secret key: publishing it is the point.
//   npx tsx scripts/round-trip.ts testnet
//   PAYER_SECRET=S... PASSKEY_FILE=~/key.pem npx tsx scripts/round-trip.ts mainnet 2
import { generateKeyPairSync } from 'node:crypto';
import { writeFileSync } from 'node:fs';
import { setTimeout as sleep } from 'node:timers/promises';
import { Asset, Keypair, Operation } from '@stellar/stellar-sdk';
import { Client, MAINNET, TESTNET, audit, chainToJson, courierToJson, deliver, openAddress, openCourier, sweepAll, toDecimal, usdc, type Receipt } from 'mortmain-sdk';
import { createPasskeyWallet } from '../prove/passkey.js';

const [network = 'testnet', dollars = '2'] = process.argv.slice(2);
const real = network === 'mainnet';
const client = new Client(real ? MAINNET : TESTNET);
const { PAYER_SECRET, PASSKEY_FILE } = process.env;
if (real && (!PAYER_SECRET || !PASSKEY_FILE)) throw new Error('Mainnet needs PAYER_SECRET and PASSKEY_FILE.');
const payer = PAYER_SECRET ? Keypair.fromSecret(PAYER_SECRET) : await client.throwawayAccount();
const dollar = usdc(client.net);
const transactions: Record<string, string> = {};

async function done(what: string, receipt: Receipt | undefined): Promise<void> {
  if (!receipt?.ok) throw new Error(`${what}: ${receipt?.hash} ended as ${receipt?.code}`);
  transactions[what] = receipt.hash;
  console.log(`${what}  ${receipt.hash}  ${toDecimal((await client.account(payer.publicKey()))!.xlm)} XLM left`);
}

// Everything that is needed to go on after a failure is written down before it is used.
const passkey = generateKeyPairSync('ec', { namedCurve: 'P-256' });
if (PASSKEY_FILE) writeFileSync(PASSKEY_FILE, passkey.privateKey.export({ type: 'pkcs8', format: 'pem' }), { flag: 'wx', mode: 0o600 });
const wallet = await createPasskeyWallet(client, payer, passkey.privateKey);
await done('wallet', wallet.deployed);

const key = Keypair.random();
console.log(`address ${key.publicKey()}, secret key ${key.secret()}`);
const { address, chain, receipts } = await openAddress(client, {
  to: wallet.address,
  assets: [dollar, Asset.native()],
  funder: payer,
  key,
  onPlanned: (planned) => { if (real) writeFileSync('address.json', chainToJson(planned, client.net)); },
});
await done('born', receipts[0]?.receipt);
const bornAt = new Date().toISOString();
await done('armed', receipts[1]?.receipt);

await done('paid in', await client.send(payer, [
  Operation.changeTrust({ asset: dollar }),
  Operation.pathPaymentStrictReceive({
    sendAsset: Asset.native(), sendMax: String(Number(dollars) * (real ? 10 : 100)), destination: address, destAsset: dollar, destAmount: dollars,
  }),
]));
await done('delivered', (await sweepAll(client, chain, payer))[0]?.receipt);

const { courier, receipt } = await openCourier(client, {
  wallet: wallet.address, exchange: payer.publicKey(), asset: dollar, amount: BigInt(Math.round(Number(dollars) * 1e7)), memo: { type: 'text', value: '1048576' }, funder: payer,
});
if (real) writeFileSync('courier.json', courierToJson(courier));
await done('courier opened', receipt);
await done('wallet pays', await wallet.pay(courier.input.address, dollar, Number(dollars)));
while ((await client.latestLedger()) < courier.opensAt) await sleep(1_000);
await done('paid out', await deliver(client, courier, payer));

await done('left there', await client.send(payer, [Operation.payment({ destination: address, asset: dollar, amount: dollars })]));
const { verdict } = await audit(client, address);
if (verdict !== 'sound') throw new Error(`The audit says ${verdict}.`);
const result = { network, forwarder: client.net.forwarder, address, deadKey: key.secret(), wallet: wallet.address, bornAt, dollars, transactions };
if (real) writeFileSync(new URL('../proof/mainnet.json', import.meta.url), `${JSON.stringify(result, null, 2)}\n`);
console.log(result);
