import { Asset, Keypair, Operation, type xdr } from '@stellar/stellar-sdk';
import { Client, TESTNET, loadChain, renew, sweepAll, usdc, type Receipt } from 'mortmain-sdk';

/** What anybody can do for an address that is not theirs. */

export const client = new Client(TESTNET);

let account: Promise<Keypair> | undefined;

/** A free account for this visit. It pays the fees of whatever the visitor presses. */
export function visitor(): Promise<Keypair> {
  account ??= client.throwawayAccount().catch((error) => {
    account = undefined;
    throw error;
  });
  return account;
}

/** Buys testnet dollars on the testnet exchange, straight into `destination`. */
export const buyDollars = (destination: string, destAmount: string): xdr.Operation =>
  Operation.pathPaymentStrictReceive({
    sendAsset: Asset.native(),
    sendMax: '2000',
    destination,
    destAsset: usdc(TESTNET),
    destAmount,
  });

export const topUp = async (address: string): Promise<Receipt[]> => [await client.send(await visitor(), [buyDollars(address, '25')])];

async function chainOf(address: string) {
  const chain = await loadChain(client, address);
  if (!chain) throw new Error('The forwarder does not know this address.');
  return chain;
}

export const deliver = async (address: string): Promise<Receipt[]> =>
  (await sweepAll(client, await chainOf(address), await visitor())).map(({ receipt }) => receipt);

/** Submits the next renewal before its time. The network has to refuse it, and the renewal is not used up. */
export async function renewEarly(address: string): Promise<Receipt[]> {
  const [chain, account] = await Promise.all([chainOf(address), client.account(address)]);
  const next = chain.links.find(({ signerTx }) => signerTx && account && BigInt(signerTx.sequence) > account.sequence);
  if (!next?.signerTx) throw new Error('This address has no renewal left.');
  return [await client.sponsor(next.signerTx, await visitor())];
}

export const renewNow = async (address: string): Promise<Receipt[]> =>
  (await renew(client, await chainOf(address), await visitor())).map(({ receipt }) => receipt);
