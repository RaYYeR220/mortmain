// Proves every claim of the README on Stellar testnet, live, with accounts it makes
// itself. Needs no keys and no setup. Exits 1 if a single claim does not hold.
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { hash } from '@stellar/stellar-sdk';
import { Client, TESTNET, codeKey, toHex } from 'mortmain-sdk';
import { attack, dust, lowered, rebuild, receive, reborn, recovery, roundTrip, sendBack } from './lanes.js';
import { Report } from './report.js';
import { makeWorld } from './world.js';

const report = new Report();
const client = new Client(TESTNET);
const { forwarder, wasmHash } = TESTNET;
console.log(`Stellar testnet, forwarder ${forwarder}\n`);

const code = report.lane('code');
const wasm = readFileSync(new URL('../artifacts/mortmain_forwarder.wasm', import.meta.url));
code.same('sha256 of the wasm in this repository', wasmHash, toHex(hash(wasm)));
const { entries } = await client.rpc.getLedgerEntries(codeKey(wasmHash));
code.same('the network runs that code', 1, entries.length);

const world = await makeWorld(client, report, process.argv.includes('--own-token'));
const lanes = { roundTrip, receive, lowered, attack, reborn, sendBack, dust, recovery, rebuild };
const results = await Promise.allSettled(Object.values(lanes).map((lane) => lane(world)));
results.forEach((r, i) => {
  if (r.status === 'rejected') {
    report.lane(Object.keys(lanes)[i]!).same('ran to the end', 'yes', (r.reason as Error).message);
  }
});

const missed = report.claims.filter((c) => !c.ok).length;
const passed = report.claims.length - missed;
const seconds = report.seconds();
console.log(`\n${passed} of ${report.claims.length} claims hold, ${missed} do not. ${seconds} seconds.`);

const save = process.argv.includes('--save');
const file = new URL(save ? '../proof/recorded.json' : '../proof/last-run.json', import.meta.url);
mkdirSync(new URL('.', file), { recursive: true });
const summary = { network: 'testnet', forwarder, wasmHash, date: new Date().toISOString(), seconds, passed, missed };
writeFileSync(file, `${JSON.stringify({ ...summary, notes: report.notes, claims: report.claims }, null, 2)}\n`);
process.exitCode = missed === 0 ? 0 : 1;
