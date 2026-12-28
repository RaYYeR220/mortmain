// Writes the recorded proofs, the published addresses and the example into the documents, so
// that nothing in them is typed by hand.
//   npx tsx scripts/render-proof.ts          updates README.md and proof/README.md
//   npx tsx scripts/render-proof.ts --check  fails if either is out of date
import { readFileSync, writeFileSync } from 'node:fs';
import { MAINNET } from 'mortmain-sdk';
import type { Claim } from '../prove/report.js';

interface Recorded {
  forwarder: string;
  wasmHash: string;
  date: string;
  seconds: number;
  passed: number;
  missed: number;
  claims: Claim[];
}

interface Mainnet {
  forwarder: string;
  address: string;
  deadKey: string;
  wallet: string;
  bornAt: string;
  dollars: string;
  transactions: Record<keyof typeof STEPS, string>;
}

const STEPS = {
  wallet: 'A wallet is created whose only signer is a passkey',
  born: 'The address is born, and its key loses all power in the same transaction',
  armed: 'Its first renewal runs',
  'paid in': 'The dollars are bought on Stellar’s own exchange and arrive at the address',
  delivered: 'They are delivered to the wallet',
  'courier opened': 'A courier is opened for the way back',
  'wallet pays': 'The passkey signs a payment to the courier',
  'paid out': 'The courier pays the other side, with the memo it asked for, and deletes itself',
  'left there': 'The dollars go back to the address, for anybody to try to take',
};

const file = (path: string) => new URL(`../${path}`, import.meta.url);
const read = (path: string) => readFileSync(file(path), 'utf8').replaceAll('\r\n', '\n');
const proof: Recorded = JSON.parse(read('proof/recorded.json'));
const future: Recorded = JSON.parse(read('proof/future.json'));
const demo: { address: string } = JSON.parse(read('proof/demo.json'));
const mainnet: Mainnet = JSON.parse(read('proof/mainnet.json'));
const EXPLORER = 'https://stellar.expert/explorer/public';
const day = proof.date.slice(0, 10);
const total = proof.passed + proof.missed;
if (future.wasmHash !== proof.wasmHash) throw new Error('The two recorded proofs are about different builds.');
const withTx = proof.claims.filter((c) => c.tx).length;

const LANES: Record<string, string> = {
  code: 'The code on the network is the code in this repository',
  trip: 'Exchange to passkey wallet and back',
  receive: 'Money arrives even after every permission ran out',
  limit: 'Renewals that live longer than the network allows',
  attack: 'Attacks that have to fail',
  reborn: 'A dishonest creator, and the audit that catches it',
  refund: 'The exchange cannot take the money',
  dust: 'Somebody tries to block a courier',
  recover: 'The optional recovery key',
  rebuild: 'Anybody can rebuild the chain',
};
const FUTURE_LANES: Record<string, string> = {
  storage: 'Everything was archived, and the storage limit is as low as it can get',
  reserve: 'The network raises the account reserve, twice',
};

const row = (c: Claim) => `| ${c.claim} | \`${c.got}\` | ${c.tx ? `[transaction](${c.tx})` : ''} |`;
function tables(claims: Claim[], titles: Record<string, string>): string {
  const unknown = claims.find((c) => !(c.lane in titles));
  if (unknown) throw new Error(`No title for lane "${unknown.lane}".`);
  return Object.entries(titles).map(([lane, title]) => {
    const rows = claims.filter((c) => c.lane === lane).map(row);
    return `### ${title}\n\n| Claim | Result | |\n|---|---|---|\n${rows.join('\n')}\n`;
  }).join('\n');
}

const page = `# Recorded proof

A failure code such as \`tx_bad_auth\` is a pass: that action had to be refused, for exactly that reason. This page is generated from [\`mainnet.json\`](mainnet.json), [\`recorded.json\`](recorded.json) and [\`future.json\`](future.json).

## On Stellar mainnet

${mainnet.dollars} real USDC went all the way round on ${mainnet.bornAt.slice(0, 10)}, in one run of [\`round-trip.ts\`](../scripts/round-trip.ts). The passkey was made in software, and the part of the exchange was played by an account of ours.

| Step | |
|---|---|
${Object.entries(STEPS).map(([step, title]) => `| ${title} | [transaction](${EXPLORER}/tx/${mainnet.transactions[step as keyof typeof STEPS]}) |`).join('\n')}

Address [\`${mainnet.address}\`](${EXPLORER}/account/${mainnet.address}), wallet \`${mainnet.wallet}\`, forwarder \`${mainnet.forwarder}\`. The code is the one that the proofs below are about.

## On Stellar testnet

One run of \`npm run prove -- --save\`, ${day}: **${proof.passed} of ${total} claims held** in ${proof.seconds} seconds, ${withTx} of them with a transaction of their own. Run \`npm run prove\` to get your own.

Forwarder \`${proof.forwarder}\`, code \`${proof.wasmHash}\`.

${tables(proof.claims, LANES)}
## On a private network whose rules change

One run of \`npm run prove:future -- --save\`, ${future.date.slice(0, 10)}: **${future.passed} of ${future.passed + future.missed} claims held** in ${future.seconds} seconds. The network runs in Docker and is gone afterwards, so there are no links here. Same contract, same code.

${tables(future.claims, FUTURE_LANES)}`;

const summary = `**On mainnet, ${mainnet.dollars} real USDC went all the way round:** to an address, to a passkey wallet and out again with a memo. [Every transaction](proof/README.md#on-stellar-mainnet).

**On testnet, ${proof.passed} of ${total} claims held**, attacks included, in the recorded run (${day}, ${proof.seconds} seconds). [Every claim with its transaction](proof/README.md#on-stellar-testnet). On a private network whose rules change, ${future.passed} of ${future.passed + future.missed}.`;

const theft = `## Take the money

This is the secret key of an address on Stellar mainnet with ${mainnet.dollars} real USDC on it, [\`${mainnet.address.slice(0, 6)}…${mainnet.address.slice(-6)}\`](${EXPLORER}/account/${mainnet.address}). It is published on purpose and gives nothing away: [the transaction that created the address](${EXPLORER}/tx/${mainnet.transactions.born}) set the weight of this key to 0. Send the money to yourself with the official [Stellar CLI](https://developers.stellar.org/docs/tools/cli):

\`\`\`sh
stellar tx new payment --amount ${Number(mainnet.dollars) * 1e7} \\
  --asset USDC:${MAINNET.usdcIssuer} \\
  --source-account ${mainnet.deadKey} \\
  --destination ${mainnet.address} \\
  --rpc-url ${MAINNET.rpcUrl} \\
  --network-passphrase "${MAINNET.passphrase}"
\`\`\`

\`\`\`
error: transaction submission failed: TxBadAuth
\`\`\`

Put your own address after \`--destination\`; the answer is the same. Then see why, in the folder from above:

\`\`\`sh
npx mortmain audit ${mainnet.address} --network mainnet
\`\`\``;

const example = `\`\`\`ts\n${read('examples/deposit-address.ts').trimEnd()}\n\`\`\``;
const fill = (text: string, name: string, content: string) => {
  const [start, end] = [`<!-- ${name} -->\n`, `<!-- /${name} -->`];
  const [from, to] = [text.indexOf(start), text.indexOf(end)];
  if (from < 0 || to < from) throw new Error(`README.md has no place for "${name}".`);
  return `${text.slice(0, from + start.length)}${content}\n${text.slice(to)}`;
};
const readme = Object.entries({ proof: summary, demo: theft, example }).reduce(
  (text, [name, content]) => fill(text, name, content),
  read('README.md').replace(/(vercel\.app\/a\/)G[A-Z2-7]{55}/g, `$1${demo.address}`),
);

const outputs = { 'README.md': readme, 'proof/README.md': page };
if (process.argv.includes('--check')) {
  const stale = Object.entries(outputs).filter(([path, text]) => read(path) !== text);
  for (const [path] of stale) console.error(`${path} is out of date. Run: npx tsx scripts/render-proof.ts`);
  process.exitCode = stale.length === 0 ? 0 : 1;
} else {
  for (const [path, text] of Object.entries(outputs)) writeFileSync(file(path), text);
  console.log(summary);
}
