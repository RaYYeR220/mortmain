// Writes the recorded proof into the documents, so that no number is typed by hand.
//   npx tsx scripts/render-proof.ts          updates README.md and proof/README.md
//   npx tsx scripts/render-proof.ts --check  fails if either is out of date
import { readFileSync, writeFileSync } from 'node:fs';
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

const file = (path: string) => new URL(`../${path}`, import.meta.url);
const read = (path: string) => readFileSync(file(path), 'utf8').replaceAll('\r\n', '\n');
const proof: Recorded = JSON.parse(read('proof/recorded.json'));
const day = proof.date.slice(0, 10);
const total = proof.passed + proof.missed;
const withTx = proof.claims.filter((c) => c.tx).length;

const LANES: Record<string, string> = {
  code: 'The code on the network is the code in this repository',
  trip: 'Exchange to passkey wallet and back',
  receive: 'Money arrives even after every permission ran out',
  limit: 'The network lowers a limit that old renewals rely on',
  attack: 'Attacks that have to fail',
  reborn: 'A dishonest creator, and the audit that catches it',
  refund: 'The exchange cannot take the money',
  dust: 'Somebody tries to block a courier',
  rebuild: 'Anybody can rebuild the chain',
};

const row = (c: Claim) => `| ${c.claim} | \`${c.got}\` | ${c.tx ? `[transaction](${c.tx})` : ''} |`;
const lanes = Object.entries(LANES).map(([lane, title]) => {
  const rows = proof.claims.filter((c) => c.lane === lane).map(row);
  return `## ${title}\n\n| Claim | Result | |\n|---|---|---|\n${rows.join('\n')}\n`;
});
const unknown = proof.claims.filter((c) => !(c.lane in LANES));
if (unknown.length > 0) throw new Error(`No title for lane "${unknown[0]!.lane}".`);

const page = `# Recorded proof

One run of \`npm run prove -- --save\` on Stellar testnet, ${day}: **${proof.passed} of ${total} claims held** in ${proof.seconds} seconds, ${withTx} of them with a transaction of their own. This page is generated from [\`recorded.json\`](recorded.json). Run \`npm run prove\` to get your own.

Forwarder \`${proof.forwarder}\`, code \`${proof.wasmHash}\`.

A failure code such as \`tx_bad_auth\` is a pass: that action had to be refused, for exactly that reason.

${lanes.join('\n')}`;

const summary = `**${proof.passed} of ${total} claims held** in the recorded run (${day}, ${proof.seconds} seconds). [Every claim with its transaction](proof/README.md).`;
const readme = read('README.md').replace(/(<!-- proof -->\n)[\s\S]*?(\n<!-- \/proof -->)/, `$1${summary}$2`);

const outputs = { 'README.md': readme, 'proof/README.md': page };
if (process.argv.includes('--check')) {
  const stale = Object.entries(outputs).filter(([path, text]) => read(path) !== text);
  for (const [path] of stale) console.error(`${path} is out of date. Run: npx tsx scripts/render-proof.ts`);
  process.exitCode = stale.length === 0 ? 0 : 1;
} else {
  for (const [path, text] of Object.entries(outputs)) writeFileSync(file(path), text);
  console.log(summary);
}
