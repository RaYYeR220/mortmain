import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { rpc } from '@stellar/stellar-sdk';
import { patient } from '../src/patient.js';

beforeEach(() => { vi.useFakeTimers(); });
afterEach(() => { vi.useRealTimers(); });

const BUSY = { error: 'preflight queue full; retry later' };
const TOO_MANY = new Error('Request failed with status code 429');

/** Simulates on a server that gives these answers in turn, the last one for ever. */
async function ask(...answers: object[]) {
  const simulateTransaction = vi.fn(async () => {
    const answer = answers.length > 1 ? answers.shift()! : answers[0]!;
    if (answer instanceof Error) throw answer;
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
