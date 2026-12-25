import { randomBytes } from 'node:crypto';
import { Asset, Keypair, Operation, StrKey } from '@stellar/stellar-sdk';
import { usdc, type Client } from 'mortmain-sdk';
import type { Report } from './report.js';

/** Accounts and money for the proof, all made on the spot from one free testnet account. */
export interface World {
  client: Client;
  report: Report;
  /** A dollar token: Circle's testnet USDC, or a stand-in if none can be bought today. */
  dollar: Asset;
  /** A funded account that also holds dollars. */
  person: () => Keypair;
  /** A funded account that has never heard of the dollar token. */
  poorExchange: Keypair;
  /** A wallet address nothing was deployed to yet. */
  newWallet: () => string;
  untilLedger: (ledger: number) => Promise<void>;
}

const PEOPLE = 14;
const DOLLARS = 20;

export async function makeWorld(client: Client, report: Report): Promise<World> {
  const bank = await client.throwawayAccount();
  const people = Array.from({ length: PEOPLE }, () => Keypair.random());
  const poorExchange = Keypair.random();
  const real = usdc(client.net);
  const need = (what: string, { ok, code }: { ok: boolean; code?: string }) => {
    if (!ok) throw new Error(`Could not set up the proof: ${what} failed with ${code}.`);
  };

  const create = [...people, poorExchange].map((k) =>
    Operation.createAccount({ destination: k.publicKey(), startingBalance: '150' }),
  );
  need('creating accounts', await client.send(bank, create));

  const total = String(PEOPLE * DOLLARS);
  const bought = await client.send(bank, [
    Operation.changeTrust({ asset: real }),
    Operation.pathPaymentStrictReceive({
      sendAsset: Asset.native(), sendMax: '2500', destination: bank.publicKey(), destAsset: real, destAmount: total,
    }),
  ]);
  const dollar = bought.ok ? real : new Asset('TESTUSD', bank.publicKey());
  if (!bought.ok) report.note(`Nobody sells testnet USDC right now (${bought.code}), so a made-up TESTUSD stands in for it.`);

  // One transaction: everybody opens a trustline and gets paid.
  const share = people.flatMap((k) => [
    Operation.changeTrust({ asset: dollar, source: k.publicKey() }),
    Operation.payment({ destination: k.publicKey(), asset: dollar, amount: String(DOLLARS) }),
  ]);
  need('handing out dollars', await client.send(bank, share, people));

  const free = [...people];
  return {
    client,
    report,
    dollar,
    poorExchange,
    person: () => {
      const next = free.pop();
      if (!next) throw new Error('The proof needs more people than it made.');
      return next;
    },
    newWallet: () => StrKey.encodeContract(randomBytes(32)),
    untilLedger: async (ledger) => {
      while ((await client.latestLedger()) < ledger) await new Promise((resolve) => setTimeout(resolve, 1_000));
    },
  };
}
