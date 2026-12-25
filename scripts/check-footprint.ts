// Checks on a live network that a renewal built from public data alone is the
// one the network itself would build, and that its fixed limits leave room.
import { randomBytes } from 'node:crypto';
import { readFileSync } from 'node:fs';
import {
  Address, Asset, BASE_FEE, Keypair, Networks, Operation, StrKey, TransactionBuilder, hash, rpc, type xdr,
} from '@stellar/stellar-sdk';
import { ARM_RESOURCE_FEE, EVERY, LIFE, LINKS, armFootprint, armResources, buildArmTx, floorFor, toHex, type Plan } from 'mortmain-sdk';

const server = new rpc.Server('https://soroban-testnet.stellar.org');
const networkPassphrase = Networks.TESTNET;
const wasm = readFileSync(new URL('../artifacts/mortmain_forwarder.wasm', import.meta.url));
const wasmHash = toHex(hash(wasm));

const deployer = Keypair.random();
await fetch(`https://friendbot.stellar.org/?addr=${deployer.publicKey()}`);

async function send(op: xdr.Operation): Promise<xdr.ScVal> {
  const source = await server.getAccount(deployer.publicKey());
  const built = new TransactionBuilder(source, { fee: BASE_FEE, networkPassphrase }).addOperation(op).setTimeout(60).build();
  const tx = await server.prepareTransaction(built);
  tx.sign(deployer);
  const sent = await server.sendTransaction(tx);
  const done = await server.pollTransaction(sent.hash, { attempts: 30 });
  if (done.status !== 'SUCCESS') throw new Error(`${sent.hash} ${done.status}`);
  return done.returnValue!;
}

await send(Operation.uploadContractWasm({ wasm }));
const forwarder = Address.fromScVal(
  await send(
    Operation.createCustomContract({
      address: new Address(deployer.publicKey()),
      wasmHash: hash(wasm),
      salt: randomBytes(32),
    }),
  ),
).toString();
console.log(`forwarder ${forwarder} wasm ${wasmHash}`);

const usdc = (issuer: string) => new Asset('USDC', issuer).contractId(networkPassphrase);
const real = [
  usdc('GBBD47IF6LWK7P7MDEVSCWR7DPUWV3NY3DTQEVFL4NAT4AQH3ZLLFLA5'),
  Asset.native().contractId(networkPassphrase),
];
// Three more token contracts, so the largest plan is measured too.
const extra = await Promise.all(
  ['ONE', 'TWO', 'THREE'].map(async (code) => {
    const issuer = Keypair.random();
    await fetch(`https://friendbot.stellar.org/?addr=${issuer.publicKey()}`);
    return new Asset(code, issuer.publicKey());
  }),
);
for (const asset of extra) await send(Operation.createStellarAssetContract({ asset }));
const tokens = [...real, ...extra.map((a) => a.contractId(networkPassphrase))];

const { sequence } = await server.getLatestLedger();
const keys = (list: xdr.LedgerKey[]) => list.map((k) => k.toXdr('hex')).sort().join();
let ok = true;
for (const count of [1, 2, 5]) {
  const plan: Plan = {
    to: StrKey.encodeContract(randomBytes(32)),
    tokens: tokens.slice(0, count),
    start: sequence, every: EVERY, life: LIFE, links: LINKS,
    base: BigInt(sequence + 1000) << 32n, floor: floorFor(count),
  };
  const address = Keypair.random().publicKey();
  const input = { passphrase: networkPassphrase, forwarder, wasmHash, address, plan };
  const tx = buildArmTx(input, { sequence: plan.base + 2n, opensAt: plan.start, until: plan.start + plan.life });
  const [mine] = (tx.operations as Operation.InvokeHostFunction[]);

  const bare = new TransactionBuilder(await server.getAccount(deployer.publicKey()), { fee: BASE_FEE, networkPassphrase })
    .addOperation(Operation.invokeHostFunction({ func: mine!.func, auth: [], source: address })).setTimeout(0).build();
  const sim = await server.simulateTransaction(bare);
  if (rpc.Api.isSimulationError(sim)) throw new Error(sim.error);
  const theirs = sim.transactionData.build().resources;
  const derived = armFootprint({ ...input, tokens: plan.tokens });
  const limits = armResources(count);
  // Ours also signs two shorter lifetimes, which the network has no use for today.
  const [root, recorded] = [mine!.auth![0]!.rootInvocation, sim.result!.auth[0]!.rootInvocation];
  const calls = (o: typeof root) => o.subInvocations.map((s) => s.toXdr('hex')).join();
  const checks = {
    readOnly: keys(derived.readOnly) === keys([...theirs.footprint.readOnly]),
    readWrite: keys(derived.readWrite) === keys([...theirs.footprint.readWrite].filter((k) => k.type !== 'account')),
    calls: recorded.function.toXdr('hex') === root.function.toXdr('hex') && calls(root).startsWith(calls(recorded)),
    lifetimes: root.subInvocations.length === 3 * recorded.subInvocations.length,
    instructions: theirs.instructions * 2 <= limits.instructions,
    writeBytes: theirs.writeBytes * 1.5 <= limits.writeBytes,
    fee: Number(sim.minResourceFee) * 10 <= ARM_RESOURCE_FEE,
  };
  ok &&= Object.values(checks).every(Boolean);
  console.log(count, 'tokens', JSON.stringify(checks), 'uses', theirs.instructions, theirs.diskReadBytes, theirs.writeBytes, 'fee', sim.minResourceFee);
}
console.log(ok ? 'OK' : 'MISMATCH');
process.exit(ok ? 0 : 1);
