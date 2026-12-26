const LEDGER_SECONDS = 5;

export const short = (id: string) => `${id.slice(0, 6)}…${id.slice(-6)}`;

/** Stroops as people write them: `25`, `4.5`, `0.0000001`. */
export function amount(stroops: bigint): string {
  const fraction = String(stroops % 10_000_000n).padStart(7, '0').replace(/0+$/, '');
  const whole = (stroops / 10_000_000n).toLocaleString('en-US');
  return fraction ? `${whole}.${fraction}` : whole;
}

/** Reads an amount somebody typed. `undefined` unless it is a number above zero that Stellar can hold. */
export function toStroops(text: string): bigint | undefined {
  const match = /^(\d{1,12})(?:[.,](\d{1,7}))?$/.exec(text.trim());
  if (!match) return undefined;
  const stroops = BigInt(match[1]!) * 10_000_000n + BigInt((match[2] ?? '').padEnd(7, '0'));
  return stroops > 0n ? stroops : undefined;
}

/** When a ledger will close, give or take: ledgers have no fixed length. */
export const dateOf = (ledger: number, current: number, now = Date.now()) =>
  new Date(now + (ledger - current) * LEDGER_SECONDS * 1000);

export const monthOf = (date: Date) => date.toLocaleDateString('en-GB', { month: 'long', year: 'numeric' });
export const dayOf = (date: Date) => date.toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric' });
