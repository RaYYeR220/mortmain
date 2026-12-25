// Opens a testnet address on the real 100-year schedule, pays it like an exchange
// would, leaves some money on it and prints its secret key.
import { randomBytes } from 'node:crypto';
import { Asset, Keypair, Operation, StrKey } from '@stellar/stellar-sdk';
import { Client, TESTNET, audit, buildBirth, deriveChain, due, newPlan } from 'mortmain-sdk';

const net = TESTNET;
const client = new Client(net);
const wallet = process.argv[2] ?? StrKey.encodeContract(randomBytes(32));
const [payer, born] = [Keypair.random(), Keypair.random()];
await fetch(`https://friendbot.stellar.org/?addr=${payer.publicKey()}`);
const usdc = new Asset('USDC', 'GBBD47IF6LWK7P7MDEVSCWR7DPUWV3NY3DTQEVFL4NAT4AQH3ZLLFLA5');
const assets = [usdc, Asset.native()];
const address = born.publicKey();

const plan = newPlan({ net, latestLedger: await client.latestLedger(), to: wallet, assets });
const chain = deriveChain({ passphrase: net.passphrase, forwarder: net.forwarder, wasmHash: net.wasmHash, address, plan });
const birth = buildBirth({ net, funder: await client.rpc.getAccount(payer.publicKey()), address, assets, plan, chain });
birth.sign(payer, born);
const receipts = { birth: await client.submit(birth), armed: undefined as unknown, paid: undefined as unknown, delivered: undefined as unknown, left: undefined as unknown };
for (const step of due(chain, (await client.account(address))!.sequence, await client.latestLedger())) {
  receipts.armed = await client.sponsor(step.tx, payer);
}
const pay = (amount: string) => Operation.payment({ destination: address, asset: usdc, amount });
receipts.paid = await client.send(payer, [
  Operation.changeTrust({ asset: usdc }),
  Operation.pathPaymentStrictReceive({ sendAsset: Asset.native(), sendMax: '1000', destination: payer.publicKey(), destAsset: usdc, destAmount: '50' }),
  pay('25'),
]);
receipts.delivered = await client.sweep(address, plan.tokens[0]!, payer);
receipts.left = await client.send(payer, [pay('25')]);
const report = await audit(client, address);
const text = (_: string, v: unknown) => (typeof v === 'bigint' ? String(v) : v);
console.log(JSON.stringify({ address, secret: born.secret(), wallet, digest: chain.digest, receipts, report }, text, 2));
