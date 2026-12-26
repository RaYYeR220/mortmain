import { describe, expect, it } from 'vitest';
import { amount, dateOf, toStroops } from '../src/ui/format.js';

describe('amounts', () => {
  it.each([
    ['25', 250_000_000n],
    [' 4.5 ', 45_000_000n],
    ['0,0000001', 1n],
    ['0', undefined],
    ['-1', undefined],
    ['1e3', undefined],
    ['0.00000001', undefined],
    ['', undefined],
  ])('reads %j', (text, stroops) => {
    expect(toStroops(text)).toBe(stroops);
  });

  it.each([
    [250_000_000n, '25'],
    [45_000_000n, '4.5'],
    [1n, '0.0000001'],
    [12_345_670_000_000n, '1,234,567'],
  ])('writes %s', (stroops, text) => {
    expect(amount(stroops)).toBe(text);
  });
});

it('turns ledgers into dates at five seconds each', () => {
  const now = Date.UTC(2026, 11, 26);
  expect(dateOf(1_382_400, 0, now).toISOString().slice(0, 10)).toBe('2027-03-16');
});
