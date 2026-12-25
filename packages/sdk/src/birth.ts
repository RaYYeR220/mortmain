import { Account, Asset, BASE_FEE, Operation, Transaction, TransactionBuilder } from '@stellar/stellar-sdk';
import type { Chain } from './derive.js';
import type { Network } from './network.js';
import { EVERY, LIFE, LINKS, floorFor, type Plan } from './plan.js';

/** Ledgers the birth transaction has to get in: about 10 minutes. */
export const BIRTH_WINDOW = 120;
/** Keeps the chain's sequence numbers above any the account could start with. */
const BASE_LEAD = 1_000;

export function newPlan(o: {
  net: Network;
  latestLedger: number;
  /** The wallet that receives everything. */
  to: string;
  assets: Asset[];
  schedule?: Partial<Pick<Plan, 'every' | 'life' | 'links'>>;
  exit?: Plan['exit'];
}): Plan {
  const start = o.latestLedger + 1;
  const plan: Plan = {
    to: o.to,
    tokens: o.assets.map((a) => a.contractId(o.net.passphrase)),
    start,
    every: o.schedule?.every ?? EVERY,
    life: o.schedule?.life ?? LIFE,
    links: o.schedule?.links ?? LINKS,
    base: BigInt(start + BASE_LEAD) << 32n,
    floor: floorFor(o.assets.filter((a) => !a.isNative()).length),
  };
  if (o.exit) plan.exit = o.exit;
  return plan;
}

const stroopsToXlm = (stroops: bigint) =>
  `${stroops / 10_000_000n}.${String(stroops % 10_000_000n).padStart(7, '0')}`;

/** The operations that open an address, in order. The audit compares history against this list. */
export function birthOperations(address: string, assets: Asset[], plan: Plan, chain: Chain) {
  const source = address;
  const trust = (tx: Transaction) =>
    Operation.setOptions({ source, signer: { preAuthTx: tx.hash(), weight: 1 } });
  const first = chain.links[0]!;
  const second = chain.links[1]?.signerTx;
  return [
    Operation.createAccount({ destination: address, startingBalance: stroopsToXlm(plan.floor) }),
    ...assets.filter((a) => !a.isNative()).map((asset) => Operation.changeTrust({ source, asset })),
    Operation.bumpSequence({ source, bumpTo: String(plan.base) }),
    trust(first.armTx),
    ...(second ? [trust(second)] : []),
    ...(chain.exitTx ? [trust(chain.exitTx)] : []),
    Operation.setOptions({ source, masterWeight: 0, lowThreshold: 1, medThreshold: 1, highThreshold: 1 }),
  ];
}

/**
 * Opens an address in one transaction. It either ends with a key of weight 0 or
 * does not exist at all, so there is no moment at which the key could be used.
 * Sign it with the funder and with the new address's key, then throw the key away.
 */
export function buildBirth(o: {
  net: Network;
  funder: Account;
  address: string;
  assets: Asset[];
  plan: Plan;
  chain: Chain;
}): Transaction {
  const operations = birthOperations(o.address, o.assets, o.plan, o.chain);
  const builder = new TransactionBuilder(o.funder, {
    fee: String(Number(BASE_FEE) * 100),
    networkPassphrase: o.net.passphrase,
  })
    .setTimeout(0)
    .setLedgerbounds(0, o.plan.start + BIRTH_WINDOW);
  for (const op of operations) builder.addOperation(op);
  return builder.build();
}
