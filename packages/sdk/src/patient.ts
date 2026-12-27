import type { rpc } from '@stellar/stellar-sdk';

type Server = Pick<
  rpc.Server,
  'serverURL' | 'simulateTransaction' | '_getLedgerEntries' | 'getTransaction' | 'sendTransaction'
>;

const patientOnes = new WeakSet<Server['simulateTransaction']>();
const FIRST_WAIT = 500;
const LAST_WAIT = 8_000;

const isBusy = (problem: string) => /retry later|status code (429|50[234])/.test(problem);

/** The SDK throws what a server reports as it came: `{ code, message }`, which is no Error and prints as nothing. */
const toError = (problem: unknown): Error =>
  problem instanceof Error ? problem : new Error((problem as { message?: string } | undefined)?.message ?? String(problem));

/** For each server, the last ledger that is known to hold one of our transactions. */
const settled = new Map<string, number>();

/** True if this answer comes from before a transaction that we know went through. */
const isBehind = (server: Server, { latestLedger }: { latestLedger: number }) =>
  latestLedger < (settled.get(String(server.serverURL)) ?? 0);

/** Repeats a question that changes nothing while the answer is `useless`, for up to 15 seconds. */
function again<Question extends unknown[], Answer extends { latestLedger: number }>(
  ask: (...question: Question) => Promise<Answer>,
  useless: (answer: Answer) => boolean = () => false,
) {
  return async function (this: Server, ...question: Question): Promise<Answer> {
    for (let wait = FIRST_WAIT; ; wait *= 2) {
      try {
        const answer = await ask.apply(this, question);
        if (wait > LAST_WAIT || !(useless(answer) || isBehind(this, answer))) return answer;
      } catch (problem) {
        const error = toError(problem);
        if (wait > LAST_WAIT || !isBusy(error.message)) throw error;
      }
      await new Promise((resolve) => setTimeout(resolve, wait));
    }
  };
}

/**
 * Makes a server object cope with two habits of public servers.
 *
 * A busy one may report that in the place of a simulation's result, so it looks as if the
 * transaction itself had failed. And one address is often many machines, some of them a
 * ledger behind the others: on mainnet about every tenth answer does not know yet what
 * was just paid or created. Both kinds of answer are asked for again.
 *
 * Give it `rpc.Server.prototype` to include servers that other libraries make.
 */
export function patient<T extends Server>(server: T): T {
  if (patientOnes.has(server.simulateTransaction)) return server;
  const { getTransaction, sendTransaction } = server;
  server._getLedgerEntries = again(server._getLedgerEntries);
  server.simulateTransaction = again(server.simulateTransaction, (answer) => 'error' in answer && isBusy(answer.error));
  server.getTransaction = async function (this: Server, hash) {
    const answer = await getTransaction.call(this, hash);
    if (answer.status !== 'NOT_FOUND') {
      const name = String(this.serverURL);
      settled.set(name, Math.max(answer.ledger, settled.get(name) ?? 0));
    }
    return answer;
  };
  // Sending is not repeated here. But a machine that is behind has no say in what is wrong.
  server.sendTransaction = async function (this: Server, tx) {
    const answer = await sendTransaction.call(this, tx);
    return answer.status === 'ERROR' && isBehind(this, answer) ? { ...answer, status: 'TRY_AGAIN_LATER' } : answer;
  };
  patientOnes.add(server.simulateTransaction);
  return server;
}
