import { readFileSync } from 'node:fs';
import { Address, Operation, SorobanDataBuilder, TransactionBuilder, hash, type Keypair, type xdr } from '@stellar/stellar-sdk';
import { codeKey, toHex, type Client } from 'mortmain-sdk';

const wasm = readFileSync(new URL('../artifacts/mortmain_forwarder.wasm', import.meta.url));
export const codeHash = hash(wasm);

/** Runs one contract operation at whatever it costs, and stops everything if it fails. */
export async function run(client: Client, payer: Keypair, op: xdr.Operation, footprint: xdr.LedgerKey[] = []) {
  const draft = new TransactionBuilder(await client.rpc.getAccount(payer.publicKey()), {
    fee: '10000',
    networkPassphrase: client.net.passphrase,
  }).addOperation(op).setTimeout(120);
  if (footprint.length > 0) draft.setSorobanData(new SorobanDataBuilder().setReadOnly(footprint).build());
  const tx = await client.rpc.prepareTransaction(draft.build());
  tx.sign(payer);
  const receipt = await client.submit(tx);
  if (!receipt.ok) throw new Error(`${receipt.hash} ended as ${receipt.code}`);
  return receipt;
}

/** Uploads the committed wasm, unless the network has it already, and creates a forwarder from it. Returns its contract id. */
export async function createForwarder(client: Client, deployer: Keypair): Promise<string> {
  const { entries } = await client.rpc.getLedgerEntries(codeKey(toHex(codeHash)));
  if (entries.length === 0) await run(client, deployer, Operation.uploadContractWasm({ wasm }));
  const address = new Address(deployer.publicKey());
  // The salt is the code hash, so a deployer can only ever make one forwarder per build.
  const created = await run(client, deployer, Operation.createCustomContract({ address, wasmHash: codeHash, salt: codeHash }));
  return String(created.returnValue);
}
