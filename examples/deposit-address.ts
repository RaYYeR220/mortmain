// Opens a deposit address for a wallet, lets somebody pay it, and delivers the money.
//   npx tsx examples/deposit-address.ts
import { randomBytes } from 'node:crypto';
import { Asset, Operation, StrKey } from '@stellar/stellar-sdk';
import { Client, TESTNET, audit, openAddress, sweepAll } from 'mortmain-sdk';

const client = new Client(TESTNET);
const payer = await client.throwawayAccount();
// Your user's smart wallet. It may not be deployed yet; any C-address works.
const wallet = StrKey.encodeContract(randomBytes(32));

const { address, chain } = await openAddress(client, { to: wallet, assets: [Asset.native()], funder: payer });
console.log(`give this to the exchange  ${address}`);
console.log(`audit                      ${(await audit(client, address)).verdict}`);

// The exchange pays it like any other account.
await client.send(payer, [Operation.payment({ destination: address, asset: Asset.native(), amount: '25' })]);
// Then anyone at all can push the money to the wallet.
await sweepAll(client, chain, payer);
console.log(`the wallet received        ${Number(await client.balance(wallet, Asset.native())) / 1e7} XLM`);
