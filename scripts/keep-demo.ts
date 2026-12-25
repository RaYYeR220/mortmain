// Keeps the public demo address worth stealing from. Runs every day: anybody may press
// "deliver", which empties it, so this renews it when due and puts 25 USDC back.
import { readFileSync } from 'node:fs';
import { Asset, Operation } from '@stellar/stellar-sdk';
import { Client, TESTNET, audit, loadChain, renew, usdc } from 'mortmain-sdk';

const { address } = JSON.parse(readFileSync(new URL('../proof/demo.json', import.meta.url), 'utf8'));
const client = new Client(TESTNET);
const dollar = usdc(TESTNET);
const payer = await client.throwawayAccount();

const chain = await loadChain(client, address);
if (!chain) throw new Error(`The forwarder does not know ${address}.`);
for (const { step, receipt } of await renew(client, chain, payer)) {
  console.log(`renewal ${step.link}, ${step.kind}: ${receipt.code ?? 'done'}`);
}
const stored = await client.extendStorage(address, payer);
console.log(`storage: ${stored.code ?? 'live'}`);

if ((await client.balance(address, dollar)) === 0n) {
  const paid = await client.send(payer, [
    Operation.pathPaymentStrictReceive({
      sendAsset: Asset.native(), sendMax: '2000', destination: address, destAsset: dollar, destAmount: '25',
    }),
  ]);
  console.log(`paid 25 USDC: ${paid.code ?? 'done'}`);
}

const { verdict } = await audit(client, address);
console.log(`audit: ${verdict}`);
if (verdict !== 'sound') process.exitCode = 1;
