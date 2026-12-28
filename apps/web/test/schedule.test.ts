import { expect, it } from 'vitest';
import bait from '../../../proof/mainnet.json' with { type: 'json' };
import { daysUntil } from '../src/landing/schedule.js';

const daysAfterBirth = (days: number) => Date.parse(bait.bornAt) + days * 86_400_000;

it('counts the days to a renewal from today, not from the birth', () => {
  expect(daysUntil(1, daysAfterBirth(0))).toBe(80);
  expect(daysUntil(1, daysAfterBirth(1.5))).toBe(79);
  expect(daysUntil(2, daysAfterBirth(1.5))).toBe(159);
  expect(daysUntil(1, daysAfterBirth(81))).toBe(0);
});
