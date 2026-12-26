// Opens one address on the real 100-year schedule for a real passkey wallet and uses it in
// both directions: money comes in, reaches the wallet, and one dollar goes out again with a
// memo. Then leaves some USDC on the address and prints its secret key: publishing it is the point.
//   npx tsx scripts/round-trip.ts testnet
//   PAYER_SECRET=S... PASSKEY_FILE=~/key.pem npx tsx scripts/round-trip.ts mainnet 5
import { generateKeyPairSync } from 'node:crypto';
import { writeFileSync } from 'node:fs';
import { setTimeout as sleep } from 'node:timers/promises';
import { Asset, Keypair, Operation } from '@stellar/stellar-sdk';
import { Client, MAINNET, TESTNET, audit, chainToJson, courierToJson, deliver, openAddress, openCourier, sweepAll, usdc, type Receipt } from 'mortmain-sdk';
import { createPasskeyWallet } from '../prove/passkey.js';

const [network = 'testnet', left = '1'] = process.argv.slice(2);
const real = network === 'mainnet';
const client = new Client(real ? MAINNET : TESTNET);
const { PAYER_SECRET, PASSKEY_FILE } = process.env;
if (real && (!PAYER_SECRET || !PASSKEY_FILE)) throw new Error('Mainnet needs PAYER_SECRET and PASSKEY_FILE.');
const payer = PAYER_SECRET ? Keypair.fromSecret(PAYER_SECRET) : await client.throwawayAccount();
const dollar = usdc(client.net);
const transactions: Record<string, string> = {};

function done(what: string, receipt: Receipt | undefined): void {
  if (!receipt?.ok) throw new Error(`${what}: ${receipt?.hash} ended as ${receipt?.code}`);
  transactions[what] = receipt.hash;
  console.log(`${what}  ${receipt.hash}`);
}
const buy = (destination: string, destAmount: string) => Operation.pathPaymentStrictReceive({
  sendAsset: Asset.native(), sendMax: String(Number(destAmount) * (real ? 10 : 100)), destination, destAsset: dollar, destAmount,
});

// Everything that is needed to go on after a failure is written down before it is used.
const passkey = generateKeyPairSync('ec', { namedCurve: 'P-256' });
if (PASSKEY_FILE) writeFileSync(PASSKEY_FILE, passkey.privateKey.export({ type: 'pkcs8', format: 'pem' }), { flag: 'wx', mode: 0o600 });
const wallet = await createPasskeyWallet(client, payer, passkey.privateKey);
done('wallet', wallet.deployed);

const key = Keypair.random();
console.log(`address ${key.publicKey()}, secret key ${key.secret()}`);
const { address, chain, receipts } = await openAddress(client, {
  to: wallet.address,
  assets: [dollar, Asset.native()],
  funder: payer,
  key,
  onPlanned: (planned) => { if (real) writeFileSync('address.json', chainToJson(planned, client.net)); },
});
done('born', receipts[0]?.receipt);
done('armed', receipts[1]?.receipt);

done('paid in', await client.send(payer, [Operation.changeTrust({ asset: dollar }), buy(address, '1')]));
done('delivered', (await sweepAll(client, chain, payer))[0]?.receipt);

const { courier, receipt } = await openCourier(client, {
  wallet: wallet.address, exchange: payer.publicKey(), asset: dollar, amount: 10_000_000n, memo: { type: 'text', value: '1048576' }, funder: payer,
});
if (real) writeFileSync('courier.json', courierToJson(courier));
done('courier opened', receipt);
done('wallet pays', await wallet.pay(courier.input.address, dollar, 1));
while ((await client.latestLedger()) < courier.opensAt) await sleep(1_000);
done('paid out', await deliver(client, courier, payer));

done('left there', await client.send(payer, [buy(address, left)]));
const { verdict } = await audit(client, address);
if (verdict !== 'sound') throw new Error(`The audit says ${verdict}.`);
const result = { network, forwarder: client.net.forwarder, address, deadKey: key.secret(), wallet: wallet.address, left, transactions };
if (real) writeFileSync(new URL('../proof/mainnet.json', import.meta.url), `${JSON.stringify(result, null, 2)}\n`);
console.log(result);
