import { Client, MAINNET, TESTNET } from 'mortmain-sdk';

/** Real money first. A network without a forwarder has no addresses yet. */
const clients = [MAINNET, TESTNET].filter((net) => net.forwarder).map((net) => new Client(net));

/** The network on which the forwarder knows this address, or testnet if none does. */
export async function homeOf(address: string): Promise<Client> {
  const answers = await Promise.allSettled(clients.map((client) => client.boundPlan(address)));
  const home = answers.findIndex((answer) => answer.status === 'fulfilled' && answer.value);
  if (home >= 0) return clients[home]!;
  for (const answer of answers) if (answer.status === 'rejected') throw answer.reason;
  return clients.at(-1)!;
}
