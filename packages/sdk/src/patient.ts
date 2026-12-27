import type { rpc } from '@stellar/stellar-sdk';

type Simulate = rpc.Server['simulateTransaction'];

const patientOnes = new WeakSet<Simulate>();
const FIRST_WAIT = 500;
const LAST_WAIT = 8_000;

const isBusy = (problem: string) => /retry later|status code (429|50[234])/.test(problem);

/**
 * Lets a server ask again, for up to 15 seconds, when it is too busy to simulate a
 * transaction. A public server reports that in the place of the result, so it looks
 * as if the transaction itself had failed. Simulating changes nothing, so asking
 * again is safe. Give it `rpc.Server.prototype` to include servers that other
 * libraries make.
 */
export function patient<T extends Pick<rpc.Server, 'simulateTransaction'>>(server: T): T {
  const simulate: Simulate = server.simulateTransaction;
  if (patientOnes.has(simulate)) return server;
  const again: Simulate = async function (this: rpc.Server, ...args) {
    for (let wait = FIRST_WAIT; ; wait *= 2) {
      try {
        const answer = await simulate.apply(this, args);
        if (!('error' in answer) || !isBusy(answer.error) || wait > LAST_WAIT) return answer;
      } catch (error) {
        if (!isBusy(String(error)) || wait > LAST_WAIT) throw error;
      }
      await new Promise((resolve) => setTimeout(resolve, wait));
    }
  };
  patientOnes.add(again);
  server.simulateTransaction = again;
  return server;
}
