import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { rpc } from '@stellar/stellar-sdk';
import { patient } from '../src/patient.js';

beforeEach(() => { vi.useFakeTimers(); });
afterEach(() => { vi.useRealTimers(); });

const BUSY = { error: 'preflight queue full; retry later' };
const TOO_MANY = new Error('Request failed with status code 429');
/** The other way a server says that it is busy. The SDK throws it as it came, and it is no Error. */
const REPORTED = { code: -32004, message: 'preflight queue full; retry later' };

/** Simulates on a server that gives these answers in turn, the last one for ever. */
async function ask(...answers: object[]) {
  const simulateTransaction = vi.fn(async () => {
    const answer = answers.length > 1 ? answers.shift()! : answers[0]!;
    if (answer instanceof Error || 'code' in answer) throw answer;
    return answer;
  });
  const server = patient(patient({ simulateTransaction } as unknown as rpc.Server));
  const outcome = server.simulateTransaction({} as never).catch((error: Error) => error);
  await vi.runAllTimersAsync();
  return { outcome: await outcome, calls: simulateTransaction.mock.calls.length };
}

it('asks a busy server again until it has time', async () => {
  expect(await ask(BUSY, TOO_MANY, { result: 1 })).toEqual({ outcome: { result: 1 }, calls: 3 });
});

it('does not repeat a transaction that would really fail', async () => {
  const refused = { error: 'HostError: Error(Contract, #9)' };
  expect(await ask(refused)).toEqual({ outcome: refused, calls: 1 });
  const broken = new Error('fetch failed');
  expect(await ask(broken)).toEqual({ outcome: broken, calls: 1 });
});

it('gives up on a server that stays busy, and says why', async () => {
  expect(await ask(BUSY)).toEqual({ outcome: BUSY, calls: 6 });
  expect(await ask(TOO_MANY)).toEqual({ outcome: TOO_MANY, calls: 6 });
});

it('understands a report that is not an Error, and passes it on as one', async () => {
  expect(await ask(REPORTED, REPORTED, { result: 1 })).toEqual({ outcome: { result: 1 }, calls: 3 });
  expect(await ask(REPORTED)).toEqual({ outcome: new Error(REPORTED.message), calls: 6 });
  const wrong = { code: -32602, message: 'invalid parameters' };
  expect(await ask(wrong)).toEqual({ outcome: new Error(wrong.message), calls: 1 });
});

/** One address with several machines behind it. Each question gets the next answer, the last one for ever. */
function manyMachines(answers: { [question: string]: object[] }, url = `https://${Math.random()}.example/`) {
  const calls: Record<string, number> = {};
  const next = (question: string) => async () => {
    calls[question] = (calls[question] ?? 0) + 1;
    const left = answers[question]!;
    return left.length > 1 ? left.shift()! : left[0]!;
  };
  const server = patient({
    serverURL: new URL(url),
    simulateTransaction: next('simulate'),
    _getLedgerEntries: next('entries'),
    getTransaction: next('receipt'),
    sendTransaction: next('send'),
  } as unknown as rpc.Server);
  return { server, calls };
}
const PAID = { status: 'SUCCESS', ledger: 100 };
const after = async <T>(answer: Promise<T>) => (await vi.runAllTimersAsync(), answer);

it('does not believe a machine that has not seen our last transaction', async () => {
  const { server, calls } = manyMachines({
    receipt: [PAID],
    simulate: [{ error: 'HostError: Error(Storage, MissingValue)', latestLedger: 99 }, { result: 1, latestLedger: 100 }],
    entries: [{ entries: [], latestLedger: 98 }, { entries: [], latestLedger: 99 }, { entries: ['new'], latestLedger: 101 }],
  });
  await server.getTransaction('');
  expect(await after(server.simulateTransaction({} as never))).toEqual({ result: 1, latestLedger: 100 });
  expect(await after(server._getLedgerEntries())).toEqual({ entries: ['new'], latestLedger: 101 });
  expect(calls).toEqual({ receipt: 1, simulate: 2, entries: 3 });
});

it('knows about a transaction that another object for the same server sent, but not on other servers', async () => {
  const old = { entries: [], latestLedger: 99 };
  const url = 'https://shared.example/';
  await manyMachines({ receipt: [PAID] }, url).server.getTransaction('');
  const same = manyMachines({ entries: [old, { entries: [], latestLedger: 100 }] }, url);
  const other = manyMachines({ entries: [old] });
  await after(same.server._getLedgerEntries());
  await after(other.server._getLedgerEntries());
  expect([same.calls, other.calls]).toEqual([{ entries: 2 }, { entries: 1 }]);
});

it('learns nothing from a transaction that is not there yet, and gives up on a server that stands still', async () => {
  const old = { entries: [], latestLedger: 99 };
  const { server, calls } = manyMachines({ receipt: [{ status: 'NOT_FOUND', latestLedger: 100 }, PAID], entries: [old] });
  await server.getTransaction('');
  expect(await after(server._getLedgerEntries())).toBe(old);
  expect(calls['entries']).toBe(1);
  await server.getTransaction('');
  expect(await after(server._getLedgerEntries())).toBe(old);
  expect(calls['entries']).toBe(7);
});

it('never sends twice, and lets only a machine that is up to date refuse', async () => {
  const { server, calls } = manyMachines({
    receipt: [PAID],
    send: [{ status: 'ERROR', latestLedger: 99 }, { status: 'ERROR', latestLedger: 100 }, { status: 'PENDING', latestLedger: 99 }],
  });
  await server.getTransaction('');
  const statuses = [];
  for (let i = 0; i < 3; i++) statuses.push((await server.sendTransaction({} as never)).status);
  expect(statuses).toEqual(['TRY_AGAIN_LATER', 'ERROR', 'PENDING']);
  expect(calls['send']).toBe(3);
});
