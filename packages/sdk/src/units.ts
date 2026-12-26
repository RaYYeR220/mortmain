/** Ledgers in a day, at 5 seconds per ledger. */
export const DAY = 17_280;
/** Ledgers in 30 days. */
export const MONTH = 30 * DAY;

/** Stroops to a plain decimal, without trailing zeros. */
export function toDecimal(stroops: bigint): string {
  const fraction = String(stroops % 10_000_000n).padStart(7, '0').replace(/0+$/, '');
  return `${stroops / 10_000_000n}${fraction && `.${fraction}`}`;
}
