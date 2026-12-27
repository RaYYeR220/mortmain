import { xdr, type Keypair, type Transaction } from '@stellar/stellar-sdk';
import type { Client, Receipt } from './client.js';

export interface RelayerAnswer {
  success: boolean;
  hash?: string;
  error?: string;
}

const answer = ({ ok, hash, code }: Receipt): RelayerAnswer =>
  ok ? { success: true, hash } : { success: false, error: code ?? 'unknown', ...(hash && { hash }) };

/**
 * What smart wallet kits call a relayer: it sends what a wallet has signed, and pays for
 * it. This one needs no server, only an account.
 *
 * Give it to a kit that sends transactions by itself for the lowest possible fee. While
 * the network is busy those are never picked up: when we first ran on mainnet the going
 * rate was 200 stroops, the kit offered 100, and no wallet came into being.
 */
export const relayer = (client: Client, payer: Keypair) => ({
  /** A call that everybody it needs has signed for. */
  send: async (func: string, auth: string[]): Promise<RelayerAnswer> =>
    answer(await client.relay(
      payer,
      xdr.HostFunction.fromXdr(func, 'base64'),
      auth.map((entry) => xdr.SorobanAuthorizationEntry.fromXdr(entry, 'base64')),
    )),

  /** A whole signed transaction. */
  sendXdr: async (transaction: Transaction): Promise<RelayerAnswer> => answer(await client.sponsor(transaction, payer)),
});
