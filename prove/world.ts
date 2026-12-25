import { randomBytes } from 'node:crypto';
import { Asset, Keypair, Operation, StrKey, type xdr } from '@stellar/stellar-sdk';
import { usdc, type Client } from 'mortmain-sdk';
import type { Report } from './report.js';

/** Accounts and money for the proof, all made on the spot from one free testnet account. */
export interface World {
  client: Client;
  report: Report;
  /** A dollar token: Circle's testnet USDC, or a stand-in if none can be bought today. */
  dollar: Asset;
  /** A new funded account that also holds dollars. */
  person: () => Keypair;
  /** A funded account that has never heard of the dollar token. */
  poorExchange: Keypair;
  /** A wallet address nothing was deployed to yet. */
  newWallet: () => string;
  untilLedger: (ledger: number) => Promise<void>;
}

/** One transaction holds 20 signatures: all of these and the bank's. */
const PEOPLE = 19;
const DOLLARS = 20;

/** `ownToken`: the reason for not even trying to buy real testnet USDC. */
export async function makeWorld(client: Client, report: Report, ownToken?: string): Promise<World> {
  const bank = await client.throwawayAccount();
  const people = Array.from({ length: PEOPLE }, () => Keypair.random());
  const poorExchange = Keypair.random();

  // One transaction makes everybody, buys the dollars and hands them out.
  const setup = (dollar: Asset, source: xdr.Operation[]) =>
    client.send(bank, [
      ...[...people, poorExchange].map((k) =>
        Operation.createAccount({ destination: k.publicKey(), startingBalance: '150' }),
      ),
      ...source,
      ...people.flatMap((k) => [
        Operation.changeTrust({ asset: dollar, source: k.publicKey() }),
        Operation.payment({ destination: k.publicKey(), asset: dollar, amount: String(DOLLARS) }),
      ]),
    ], people);
  const buy = async () => {
    dollar = usdc(client.net);
    return setup(dollar, [
      Operation.changeTrust({ asset: dollar }),
      Operation.pathPaymentStrictReceive({
        sendAsset: Asset.native(),
        sendMax: '2500',
        destination: bank.publicKey(),
        destAsset: dollar,
        destAmount: String(PEOPLE * DOLLARS),
      }),
    ]);
  };
  let dollar = Asset.native();
  let made = ownToken ? { ok: false, code: ownToken } : await buy();
  if (!made.ok) {
    report.note(`A made-up TESTUSD stands in for USDC: ${made.code}.`);
    dollar = new Asset('TESTUSD', bank.publicKey());
    made = await setup(dollar, []);
    if (made.ok) made = await client.deployAsset(dollar, bank);
  }
  if (!made.ok) throw new Error(`Could not set up the proof: ${made.code}.`);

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
