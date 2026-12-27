// Opens the public demo address on testnet, on the real 100-year schedule, pays it
// 50 USDC, delivers half and leaves the rest there. Writes proof/demo.json, which
// holds the address's secret key: publishing it is the point.
import { randomBytes } from 'node:crypto';
import { writeFileSync } from 'node:fs';
import { Asset, Operation, StrKey } from '@stellar/stellar-sdk';
import { Client, TESTNET, audit, openAddress, usdc, type Receipt } from 'mortmain-sdk';

const client = new Client(TESTNET);
const funder = await client.throwawayAccount();
const dollar = usdc(TESTNET);
const wallet = process.argv[2] ?? StrKey.encodeContract(randomBytes(32));

function ok(receipt: Receipt): string {
  if (!receipt.ok) throw new Error(`${receipt.hash} ended as ${receipt.code}`);
  return receipt.hash;
}

const { address, deadKey, receipts } = await openAddress(client, { to: wallet, assets: [dollar, Asset.native()], funder });
const born = ok(receipts[0]!.receipt);
const bornAt = new Date().toISOString();
ok(receipts.at(-1)!.receipt);

const pay = Operation.payment({ destination: address, asset: dollar, amount: '25' });
const paid = ok(await client.send(funder, [
  Operation.changeTrust({ asset: dollar }),
  Operation.pathPaymentStrictReceive({
    sendAsset: Asset.native(), sendMax: '2000', destination: funder.publicKey(), destAsset: dollar, destAmount: '50',
  }),
  pay,
]));
const delivered = ok(await client.sweep(address, dollar.contractId(TESTNET.passphrase), funder));
ok(await client.send(funder, [pay]));

const { verdict } = await audit(client, address);
if (verdict !== 'sound') throw new Error(`The audit says ${verdict}.`);
const demo = { network: TESTNET.name, forwarder: TESTNET.forwarder, address, deadKey, wallet, bornAt, born, paid, delivered };
writeFileSync(new URL('../proof/demo.json', import.meta.url), `${JSON.stringify(demo, null, 2)}\n`);
console.log(demo);
