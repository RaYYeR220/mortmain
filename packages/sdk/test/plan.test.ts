import { describe, expect, it } from 'vitest';
import { MuxedAccount, Account, Networks, xdr } from '@stellar/stellar-sdk';
import { EVERY, LIFE, LINKS, PlanError, floorFor, reserveToLeave, planFromScVal, planToScVal, renewalReserve, validatePlan, type Plan } from '../src/plan.js';
import { ADDRESS, FORWARDER, RECOVERY, USDC_ID, WALLET, XLM_ID, samplePlan } from './fixtures.js';

const codeOf = (plan: Plan): string => {
  try {
    validatePlan(plan, FORWARDER);
  } catch (e) {
    if (e instanceof PlanError) return e.code;
    throw e;
  }
  return 'ok';
};

describe('plan encoding', () => {
  it('survives a round trip through the contract format', () => {
    for (const plan of [samplePlan(), samplePlan({ exit: { key: RECOVERY, gap: 5_000_000 } })]) {
      const wire = planToScVal(plan).toXdr('base64');
      expect(planFromScVal(xdr.ScVal.fromXdr(wire, 'base64'))).toEqual(plan);
    }
  });
});

describe('default schedule', () => {
  it('covers 100 years and survives one missed renewal', () => {
    const ledgersPerDay = 86_400 / 5;
    const covered = (LINKS - 1) * EVERY + LIFE;
    expect(covered / ledgersPerDay / 365.25).toBeGreaterThan(100);
    expect((LIFE - 2 * EVERY) / ledgersPerDay).toBeGreaterThan(13);
  });
});

describe('floorFor', () => {
  it('covers a renewal with a recovery key even if the network doubles its base reserve', () => {
    const doubled = 10_000_000n;
    for (const tokens of [[XLM_ID], [USDC_ID, XLM_ID]]) {
      const plan = samplePlan({ tokens, exit: { key: RECOVERY, gap: 5_000_000 } });
      expect(floorFor(tokens.length - 1)).toBeGreaterThanOrEqual(renewalReserve(plan, Networks.TESTNET, doubled));
    }
    expect(floorFor(1)).toBe(60_000_000n);
  });
});

describe('reserveToLeave', () => {
  it('asks for the third more that the forwarder wants to see, but only if there are renewals to come', () => {
    expect(reserveToLeave(samplePlan(), 2, 5_000_000n)).toBe(26_666_667n);
    expect(reserveToLeave(samplePlan({ links: 1 }), 2, 5_000_000n)).toBe(20_000_000n);
  });
});

describe('validatePlan', () => {
  it('accepts the default schedule', () => {
    expect(codeOf(samplePlan())).toBe('ok');
    expect(codeOf(samplePlan({ exit: { key: RECOVERY, gap: 3_000_001 } }))).toBe('ok');
  });

  it('names what is wrong with the wallet', () => {
    const muxed = new MuxedAccount(new Account(ADDRESS, '0'), '7').accountId();
    const typo = WALLET.slice(0, 20) + (WALLET[20] === 'A' ? 'B' : 'A') + WALLET.slice(21);
    expect(codeOf(samplePlan({ to: ADDRESS }))).toBe('wallet_is_classic');
    expect(codeOf(samplePlan({ to: muxed }))).toBe('wallet_is_muxed');
    expect(codeOf(samplePlan({ to: typo }))).toBe('wallet_malformed');
    expect(codeOf(samplePlan({ to: '' }))).toBe('wallet_malformed');
    expect(codeOf(samplePlan({ to: FORWARDER }))).toBe('wallet_is_forwarder');
  });

  it('refuses token lists that cannot work', () => {
    expect(codeOf(samplePlan({ tokens: [] }))).toBe('no_tokens');
    expect(codeOf(samplePlan({ tokens: Array(6).fill(USDC_ID) }))).toBe('too_many_tokens');
    expect(codeOf(samplePlan({ tokens: [USDC_ID, XLM_ID, USDC_ID] }))).toBe('token_repeated');
    expect(codeOf(samplePlan({ tokens: ['USDC'] }))).toBe('token_malformed');
  });

  it('refuses schedules with gaps or without an end', () => {
    expect(codeOf(samplePlan({ life: 2 * 1_382_400 }))).toBe('gap_after_one_miss');
    expect(codeOf(samplePlan({ links: 0 }))).toBe('links_out_of_range');
    expect(codeOf(samplePlan({ start: 4_290_000_000 }))).toBe('schedule_overflow');
    expect(codeOf(samplePlan({ links: 1, every: 0, life: 300 }))).toBe('ok');
    expect(codeOf(samplePlan({ links: 3_001, every: 10, life: 30 }))).toBe('links_out_of_range');
    expect(codeOf(samplePlan({ links: 2_900 }))).toBe('ok');
  });

  it('refuses a lifetime that would leave the address dark for years', () => {
    expect(codeOf(samplePlan({ life: 4_000_001 }))).toBe('life_too_long');
    expect(codeOf(samplePlan({ life: 4_000_000 }))).toBe('ok');
  });

  it('refuses sequence numbers that the account could not reach', () => {
    expect(codeOf(samplePlan({ base: (1n << 63n) - 1n }))).toBe('sequence_out_of_range');
    expect(codeOf(samplePlan({ base: 0n }))).toBe('sequence_out_of_range');
  });

  it('refuses a recovery key that could wake up while the chain is healthy', () => {
    expect(codeOf(samplePlan({ exit: { key: RECOVERY, gap: 3_000_000 } }))).toBe('exit_gap_too_short');
    expect(codeOf(samplePlan({ exit: { key: WALLET, gap: 9_000_000 } }))).toBe('exit_key_malformed');
    expect(codeOf(samplePlan({ exit: { key: RECOVERY, gap: 4_294_967_296 } }))).toBe('exit_gap_too_long');
  });
});
