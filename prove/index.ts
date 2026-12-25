// Proves every claim of the README on Stellar testnet, live, with accounts it makes
// itself. Needs no keys and no setup. Exits 1 if a single claim does not hold.
import { readFileSync } from 'node:fs';
import { hash } from '@stellar/stellar-sdk';
import { Client, TESTNET, codeKey, toHex } from 'mortmain-sdk';
import { attack, dust, lowered, rebuild, receive, reborn, recovery, roundTrip, sendBack } from './lanes.js';
import { Report, finish, runLanes } from './report.js';
import { makeWorld } from './world.js';

const report = new Report('https://stellar.expert/explorer/testnet/tx/');
const client = new Client(TESTNET);
const { forwarder, wasmHash } = TESTNET;
console.log(`Stellar testnet, forwarder ${forwarder}\n`);

const code = report.lane('code');
const wasm = readFileSync(new URL('../artifacts/mortmain_forwarder.wasm', import.meta.url));
code.same('sha256 of the wasm in this repository', wasmHash, toHex(hash(wasm)));
const { entries } = await client.rpc.getLedgerEntries(codeKey(wasmHash));
code.same('the network runs that code', 1, entries.length);

const world = await makeWorld(client, report, process.argv.includes('--own-token') ? 'asked for with --own-token' : undefined);
const lanes = { roundTrip, receive, lowered, attack, reborn, sendBack, dust, recovery, rebuild };
await runLanes(world, lanes);

const name = process.argv.includes('--save') ? 'recorded' : 'last-run';
finish(report, new URL(`../proof/${name}.json`, import.meta.url), { network: TESTNET.name, forwarder, wasmHash });
