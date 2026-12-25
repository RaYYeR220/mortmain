import { randomBytes } from 'node:crypto';
import { Account, Asset, Keypair, Operation, StrKey, TransactionBuilder } from '@stellar/stellar-sdk';
import { Client, TESTNET, buildBirth, deriveChain, due, expectedSigners, newPlan, type Receipt } from 'mortmain-sdk';

const net = { ...TESTNET, forwarder: process.argv[2]!, wasmHash: process.argv[3]! };
const c = new Client(net);
const t0 = Date.now();
const log = (what: string, r?: Receipt) =>
  console.log(`${((Date.now() - t0) / 1000).toFixed(0)}s`.padEnd(5), what, r ? `${r.ok ? 'ok' : r.code} ${r.returnValue ?? ''} ${r.hash}` : '');
const until = async (n: number) => { while ((await c.latestLedger()) < n) await new Promise((r) => setTimeout(r, 1000)); };

const [funder, exchange, stranger, born] = [0, 0, 0, 0].map(() => Keypair.random()) as [Keypair, Keypair, Keypair, Keypair];
await Promise.all([funder, exchange, stranger].map((k) => fetch(`https://friendbot.stellar.org/?addr=${k.publicKey()}`)));
const usdc = new Asset('USDC', 'GBBD47IF6LWK7P7MDEVSCWR7DPUWV3NY3DTQEVFL4NAT4AQH3ZLLFLA5');
const assets = [usdc, Asset.native()];
const address = born.publicKey();
const wallet = StrKey.encodeContract(randomBytes(32));
log(`address ${address} wallet ${wallet}`);

const bought = c.send(exchange, [
  Operation.changeTrust({ asset: usdc }),
  Operation.pathPaymentStrictReceive({ sendAsset: Asset.native(), sendMax: '500', destination: exchange.publicKey(), destAsset: usdc, destAmount: '10' }),
]).then((r) => log('exchange buys 10 USDC', r));

const plan = newPlan({ net, latestLedger: await c.latestLedger(), to: wallet, assets, schedule: { every: 6, life: 14, links: 5 } });
const chain = deriveChain({ passphrase: net.passphrase, forwarder: net.forwarder, wasmHash: net.wasmHash, address, plan });
const tx = buildBirth({ net, funder: await c.rpc.getAccount(funder.publicKey()), address, assets, plan, chain });
tx.sign(funder, born);
log('birth', await c.submit(tx));

const run = async (label: string) => {
  const me = (await c.account(address))!;
  for (const s of due(chain, me.sequence, await c.latestLedger())) log(`${label}: ${s.kind} ${s.link}`, await c.sponsor(s.tx, stranger));
};
await run('first renewal');
await bought;
log('exchange pays', await c.send(exchange, [
  Operation.payment({ destination: address, asset: usdc, amount: '6' }),
  Operation.payment({ destination: address, asset: Asset.native(), amount: '3' }),
]));
for (const token of plan.tokens) log('sweep', await c.sweep(address, token, stranger));
log('sweep again', await c.sweep(address, plan.tokens[1]!, stranger));

const theft = new TransactionBuilder(new Account(address, String((await c.account(address))!.sequence)), { fee: '10000', networkPassphrase: net.passphrase })
  .addOperation(Operation.payment({ destination: stranger.publicKey(), asset: Asset.native(), amount: '1' })).setTimeout(60).build();
theft.sign(born);
log('theft with the real key', await c.submit(theft));
log('link 4 too early', await c.sponsor(chain.links[4]!.signerTx!, stranger));
log('unsponsored renewal', await c.submit(chain.links[1]!.armTx));
log('extend storage', await c.extendStorage(address, stranger));
log(`plan record lives until ${(await c.boundPlan(address))!.liveUntil}`);

await until(plan.start + 18);
log('two renewals were missed and the allowance is dead');
log('exchange pays', await c.send(exchange, [Operation.payment({ destination: address, asset: usdc, amount: '4' })]));
log('sweep', await c.sweep(address, plan.tokens[0]!, stranger));
await run('catching up');
log('sweep', await c.sweep(address, plan.tokens[0]!, stranger));
const end = (await c.account(address))!;
log(`xlm left ${end.xlm} floor ${plan.floor}; signers as derived: ${end.signers.map((s) => s.key).sort().join() === expectedSigners(chain, end.sequence).join()}`);
