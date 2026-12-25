// Uploads artifacts/mortmain_forwarder.wasm and creates one forwarder from it.
// Testnet: npx tsx scripts/deploy.ts            (uses a throwaway friendbot account)
// Mainnet: DEPLOYER_SECRET=S... npx tsx scripts/deploy.ts mainnet
import { readFileSync } from 'node:fs';
import { Address, Keypair, Operation, hash, rpc, TransactionBuilder, type xdr } from '@stellar/stellar-sdk';
import { MAINNET, TESTNET, toHex } from 'mortmain-sdk';

const net = process.argv[2] === 'mainnet' ? MAINNET : TESTNET;
const server = new rpc.Server(net.rpcUrl);
const wasm = readFileSync(new URL('../artifacts/mortmain_forwarder.wasm', import.meta.url));

let deployer: Keypair;
if (process.env['DEPLOYER_SECRET']) {
  deployer = Keypair.fromSecret(process.env['DEPLOYER_SECRET']);
} else if (net === TESTNET) {
  deployer = Keypair.random();
  await fetch(`https://friendbot.stellar.org/?addr=${deployer.publicKey()}`);
} else {
  throw new Error('Set DEPLOYER_SECRET to deploy on mainnet.');
}

async function send(op: xdr.Operation) {
  const source = await server.getAccount(deployer.publicKey());
  const draft = new TransactionBuilder(source, { fee: '10000', networkPassphrase: net.passphrase })
    .addOperation(op)
    .setTimeout(120)
    .build();
  const tx = await server.prepareTransaction(draft);
  tx.sign(deployer);
  const { hash: id } = await server.sendTransaction(tx);
  const done = await server.pollTransaction(id, { attempts: 60 });
  if (done.status !== 'SUCCESS') throw new Error(`${id} ended as ${done.status}`);
  console.log(`tx        ${id}`);
  return done.returnValue!;
}

const codeHash = hash(wasm);
await send(Operation.uploadContractWasm({ wasm }));
// The salt is the code hash, so a deployer can only ever make one forwarder per build.
const created = await send(
  Operation.createCustomContract({
    address: new Address(deployer.publicKey()),
    wasmHash: codeHash,
    salt: codeHash,
  }),
);
console.log(`network   ${net.name}`);
console.log(`forwarder ${Address.fromScVal(created).toString()}`);
console.log(`wasm hash ${toHex(codeHash)}`);
