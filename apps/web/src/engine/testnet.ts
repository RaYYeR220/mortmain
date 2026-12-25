import { Asset, Keypair, Operation, type xdr } from '@stellar/stellar-sdk';
import {
  Client,
  TESTNET,
  advance,
  checkCourier,
  courierFromJson,
  courierToJson,
  loadChain,
  openAddress,
  openCourier,
  parseAsset,
  sweepAll,
  usdc,
  validateWallet,
} from 'mortmain-sdk';
import type { Accounts, Operations } from './journey.js';
import { createWallet, payFromWallet } from './wallet.js';

/** What the test exchange withdraws. */
export const WITHDRAWAL = '25';
/** Real couriers wait about an hour before they return money. A visitor should not have to. */
const SHORT_REFUND = 24;

export const client = new Client(TESTNET);

const assetOf = ({ asset }: Accounts): Asset => parseAsset(TESTNET, asset);
const payerOf = ({ payer }: Accounts): Keypair => Keypair.fromSecret(payer);

/** One free account from friendbot opens the two exchanges and buys the first one its dollars. */
async function makeAccounts(): Promise<Accounts> {
  const payer = await client.throwawayAccount();
  const [exchange, refusingExchange] = [Keypair.random(), Keypair.random()];
  const open = (account: Keypair, startingBalance: string) =>
    Operation.createAccount({ destination: account.publicKey(), startingBalance });
  const dollar = usdc(TESTNET);
  const buyDollars: xdr.Operation[] = [
    Operation.changeTrust({ asset: dollar, source: exchange.publicKey() }),
    Operation.pathPaymentStrictReceive({
      sendAsset: Asset.native(),
      sendMax: '2000',
      destination: exchange.publicKey(),
      destAsset: dollar,
      destAmount: '100',
    }),
  ];
  const secrets = { payer: payer.secret(), exchange: exchange.secret(), refusingExchange: refusingExchange.secret() };
  const both = [open(exchange, '200'), open(refusingExchange, '10')];
  if ((await client.send(payer, [...both, ...buyDollars], [exchange])).ok) return { ...secrets, asset: 'USDC' };
  const plain = await client.send(payer, both);
  if (!plain.ok) throw new Error(`The test exchange could not be opened: ${plain.code}. Try again.`);
  return { ...secrets, asset: 'XLM' };
}

export const operations: Operations = {
  makeAccounts,

  createWallet: (accounts) => createWallet(TESTNET, payerOf(accounts)),

  checkWallet: (address) => validateWallet(address, TESTNET.forwarder),

  openDeposit: (accounts, wallet, onStep) =>
    openAddress(client, { to: wallet, assets: [usdc(TESTNET), Asset.native()], funder: payerOf(accounts), onStep }),

  withdraw: (accounts, deposit) =>
    client.send(Keypair.fromSecret(accounts.exchange), [
      Operation.payment({ destination: deposit, asset: assetOf(accounts), amount: WITHDRAWAL }),
    ]),

  async deliver(accounts, deposit) {
    const chain = await loadChain(client, deposit);
    if (!chain) throw new Error('The forwarder does not know this address.');
    return (await sweepAll(client, chain, payerOf(accounts))).map(({ receipt }) => receipt);
  },

  async openCourier(accounts, wallet, { amount, memo, refuse }) {
    const to = Keypair.fromSecret(refuse ? accounts.refusingExchange : accounts.exchange).publicKey();
    const { courier, receipt } = await openCourier(client, {
      funder: payerOf(accounts),
      wallet,
      exchange: to,
      memo: { type: 'text', value: memo },
      asset: assetOf(accounts),
      amount: BigInt(amount),
      ...(refuse && { refundAfter: SHORT_REFUND }),
    });
    return { address: courier.input.address, json: courierToJson(courier), receipt };
  },

  async payCourier(accounts, { json }) {
    const courier = courierFromJson(TESTNET, json);
    const { status, detail } = await checkCourier(client, courier);
    if (status === 'fail') throw new Error(detail);
    const { wallet, address, asset, amount } = courier.input;
    return payFromWallet(TESTNET, payerOf(accounts), { wallet, to: address, asset, stroops: amount });
  },

  async advanceCourier(accounts, { json }) {
    const { state, receipt } = await advance(client, courierFromJson(TESTNET, json), payerOf(accounts));
    const progress =
      state === 'waiting for the money' || state === 'refunded' ? state
      : state === 'delivered' || state === 'closed' ? 'delivered'
      : state === 'waiting to close' ? 'refunded'
      : 'moving';
    return { progress, ...(receipt && { receipt }) };
  },

  pause: () => new Promise((resolve) => setTimeout(resolve, 1_500)),
};
