// Uploads artifacts/mortmain_forwarder.wasm, creates one forwarder from it and keeps
// both in storage for 173 days. Anyone can extend that later.
// Testnet: npx tsx scripts/deploy.ts            (uses a throwaway friendbot account)
// Mainnet: DEPLOYER_SECRET=S... npx tsx scripts/deploy.ts mainnet
import { Keypair, Operation } from '@stellar/stellar-sdk';
import { Client, LIFE, MAINNET, TESTNET, codeKey, instanceKey, toHex } from 'mortmain-sdk';
import { codeHash, createForwarder, run } from './forwarder.js';

const client = new Client(process.argv[2] === 'mainnet' ? MAINNET : TESTNET);
const secret = process.env['DEPLOYER_SECRET'];
if (!secret && client.net === MAINNET) throw new Error('Set DEPLOYER_SECRET to deploy on mainnet.');
const deployer = secret ? Keypair.fromSecret(secret) : await client.throwawayAccount();

const forwarder = await createForwarder(client, deployer);
await run(client, deployer, Operation.extendFootprintTtl({ extendTo: LIFE }), [instanceKey(forwarder), codeKey(toHex(codeHash))]);
console.log(`network   ${client.net.name}`);
console.log(`forwarder ${forwarder}`);
console.log(`wasm hash ${toHex(codeHash)}`);
