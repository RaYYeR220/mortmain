import { Address, Asset, StrKey, nativeToScVal, scValToNative, xdr } from '@stellar/stellar-sdk';

/**
 * Ledgers between two renewals: 80 days at 5 seconds per ledger. Two of these fit
 * into one `LIFE`, so a renewal that never happens leaves no gap.
 */
export const EVERY = 1_382_400;
/** Ledgers one renewal stays valid: about 173 days, just under the network maximum of 180. */
export const LIFE = 3_000_000;
/** Renewals in a chain: 100 years. */
export const LINKS = 456;
export const MAX_TOKENS = 5;

const MAX_LINKS = 3_000;
/**
 * Three quarters of this is less than the network allows today. With a much longer
 * life an address could work now and then accept no renewal for years.
 */
const MAX_LIFE = 4_000_000;
const MAX_U32 = 0xffff_ffff;
/** Far below the last possible sequence number, so that every link has one. */
const MAX_BASE = 1n << 62n;
/** What Stellar asks accounts to hold per entry since 2019, in stroops. */
export const BASE_RESERVE = 5_000_000n;

export interface Plan {
  /** The wallet that receives everything (a C-address). */
  to: string;
  /** Token contract ids the address accepts. */
  tokens: string[];
  /** Ledger at which the first renewal opens. */
  start: number;
  /** Ledgers between two renewals. */
  every: number;
  /** Ledgers one renewal stays valid. */
  life: number;
  /** Number of renewals. */
  links: number;
  /** Sequence number the chain counts from. */
  base: bigint;
  /** Stroops of XLM that always stay on the address. */
  floor: bigint;
  /** Optional recovery key, usable only after `gap` ledgers without activity. */
  exit?: { key: string; gap: number };
}

export type PlanErrorCode =
  | 'wallet_is_classic'
  | 'wallet_is_muxed'
  | 'wallet_malformed'
  | 'wallet_is_forwarder'
  | 'no_tokens'
  | 'too_many_tokens'
  | 'token_malformed'
  | 'token_repeated'
  | 'links_out_of_range'
  | 'gap_after_one_miss'
  | 'life_too_long'
  | 'sequence_out_of_range'
  | 'schedule_overflow'
  | 'floor_negative'
  | 'exit_key_malformed'
  | 'exit_gap_too_short'
  | 'exit_gap_too_long';

export class PlanError extends Error {
  constructor(
    readonly code: PlanErrorCode,
    message: string,
  ) {
    super(message);
    this.name = 'PlanError';
  }
}

/**
 * XLM that stays on an address: enough for the account, its trustlines, two chain
 * signers and a recovery signer, even after the network doubles its base reserve.
 */
export function floorFor(trustlines: number, baseReserve = BASE_RESERVE): bigint {
  return BigInt(5 + trustlines) * 2n * baseReserve;
}

/** The tokens of a plan that need a trustline: all but XLM. */
export function trustedTokens(plan: Plan, passphrase: string): string[] {
  const native = Asset.native().contractId(passphrase);
  return plan.tokens.filter((t) => t !== native);
}

/**
 * XLM the address has to hold when it is renewed: for the account itself, its
 * trustlines, two chain signers and the recovery signer. With less, the renewal
 * fails, is used up, and the chain ends there.
 */
export function renewalReserve(plan: Plan, passphrase: string, baseReserve: bigint): bigint {
  const entries = 2 + trustedTokens(plan, passphrase).length + 2 + (plan.exit ? 1 : 0);
  return BigInt(entries) * baseReserve;
}

/**
 * XLM a delivery has to leave on an account with this many entries, on the day it is
 * made. The forwarder wants to see a third more than the reserve of an address with a
 * chain, because the next renewal takes one more entry. Normally `floor` covers this.
 */
export function reserveToLeave(plan: Plan, subentries: number, baseReserve: bigint): bigint {
  const reserve = BigInt(2 + subentries) * baseReserve;
  return plan.links > 1 ? (reserve * 4n + 2n) / 3n : reserve;
}

/** Throws if `to` cannot be the wallet of a deposit address. */
export function validateWallet(to: string, forwarder: string): void {
  if (StrKey.isValidMed25519PublicKey(to)) {
    throw new PlanError('wallet_is_muxed', `${to} is a muxed M-address. Use the wallet's C-address.`);
  }
  if (StrKey.isValidEd25519PublicKey(to)) {
    throw new PlanError(
      'wallet_is_classic',
      `${to} is a classic G-address. An exchange can already pay it directly; Mortmain is for C-addresses.`,
    );
  }
  if (!StrKey.isValidContract(to)) {
    throw new PlanError('wallet_malformed', `"${to}" is not a valid C-address. Check it for a typo.`);
  }
  if (to === forwarder) {
    throw new PlanError('wallet_is_forwarder', 'That is the forwarder contract itself, not a wallet.');
  }
}

/** Throws a PlanError if the chain could not work as described. */
export function validatePlan(plan: Plan, forwarder: string): void {
  validateWallet(plan.to, forwarder);
  if (plan.tokens.length === 0) throw new PlanError('no_tokens', 'A plan needs at least one token.');
  if (plan.tokens.length > MAX_TOKENS) {
    throw new PlanError('too_many_tokens', `An address can accept at most ${MAX_TOKENS} tokens.`);
  }
  for (const token of plan.tokens) {
    if (!StrKey.isValidContract(token)) {
      throw new PlanError('token_malformed', `"${token}" is not a token contract id.`);
    }
  }
  if (new Set(plan.tokens).size !== plan.tokens.length) {
    throw new PlanError('token_repeated', 'The same token is listed twice.');
  }
  if (!Number.isInteger(plan.links) || plan.links < 1 || plan.links > MAX_LINKS) {
    throw new PlanError('links_out_of_range', `A chain has 1 to ${MAX_LINKS} links.`);
  }
  if (plan.links > 1 && plan.life <= 2 * plan.every) {
    throw new PlanError(
      'gap_after_one_miss',
      'Each renewal must outlive two waits, or a single missed renewal stops deliveries.',
    );
  }
  if (plan.life > MAX_LIFE) {
    throw new PlanError('life_too_long', `A renewal can last ${MAX_LIFE} ledgers at most.`);
  }
  if (plan.base <= 0n || plan.base >= MAX_BASE) {
    throw new PlanError('sequence_out_of_range', 'The sequence numbers of the chain are out of range.');
  }
  if (plan.start + plan.links * plan.every + plan.life > MAX_U32) {
    throw new PlanError('schedule_overflow', 'The chain runs past the last possible ledger number.');
  }
  if (plan.floor < 0n) throw new PlanError('floor_negative', 'The reserve cannot be negative.');
  if (plan.exit) {
    if (!StrKey.isValidEd25519PublicKey(plan.exit.key)) {
      throw new PlanError('exit_key_malformed', `"${plan.exit.key}" is not a valid recovery G-address.`);
    }
    if (plan.exit.gap <= plan.life) {
      throw new PlanError(
        'exit_gap_too_short',
        `The recovery key must wait longer than one renewal lasts (${plan.life} ledgers).`,
      );
    }
    if (plan.exit.gap > MAX_U32) {
      throw new PlanError('exit_gap_too_long', `The recovery key can wait ${MAX_U32} ledgers at most.`);
    }
  }
}

const u32 = (n: number) => nativeToScVal(n, { type: 'u32' });
const symbol = (s: string) => nativeToScVal(s, { type: 'symbol' });
const contractAddress = (id: string) => new Address(id).toScVal();

/** Struct encoding used by the contract: a map with symbol keys in alphabetical order. */
function struct(fields: Record<string, xdr.ScVal>): xdr.ScVal {
  return xdr.ScVal.scvMap(
    Object.keys(fields)
      .sort()
      .map((name) => new xdr.ScMapEntry({ key: symbol(name), val: fields[name]! })),
  );
}

export function planToScVal(plan: Plan): xdr.ScVal {
  return struct({
    base: nativeToScVal(plan.base, { type: 'u64' }),
    every: u32(plan.every),
    exit: xdr.ScVal.scvVec(
      plan.exit
        ? [symbol('After'), u32(plan.exit.gap), xdr.ScVal.scvBytes(StrKey.decodeEd25519PublicKey(plan.exit.key))]
        : [symbol('None')],
    ),
    floor: nativeToScVal(plan.floor, { type: 'i128' }),
    life: u32(plan.life),
    links: u32(plan.links),
    start: u32(plan.start),
    to: contractAddress(plan.to),
    tokens: xdr.ScVal.scvVec(plan.tokens.map(contractAddress)),
  });
}

export function planFromScVal(value: xdr.ScVal): Plan {
  const raw = scValToNative(value) as Omit<Plan, 'exit'> & {
    exit: ['None'] | ['After', number, Uint8Array];
  };
  const plan: Plan = {
    to: String(raw.to),
    tokens: raw.tokens.map(String),
    start: raw.start,
    every: raw.every,
    life: raw.life,
    links: raw.links,
    base: BigInt(raw.base),
    floor: BigInt(raw.floor),
  };
  if (raw.exit[0] === 'After') {
    const [, gap, key] = raw.exit;
    plan.exit = { gap, key: StrKey.encodeEd25519PublicKey(key as Parameters<typeof StrKey.encodeEd25519PublicKey>[0]) };
  }
  return plan;
}
