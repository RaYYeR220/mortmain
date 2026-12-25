import type { AuditReport, Receipt, Status } from 'mortmain-sdk';

const MARK: Record<Status, string> = { pass: 'ok  ', warn: 'note', fail: 'FAIL', unknown: '??  ' };

export const toJson = (value: unknown) =>
  JSON.stringify(value, (_, v: unknown) => (typeof v === 'bigint' ? String(v) : v), 2);

export function reportLines(report: AuditReport): string[] {
  const width = Math.max(0, ...report.checks.map((c) => c.title.length));
  return [
    `${report.address}  ${report.verdict.toUpperCase()}`,
    report.summary,
    ...report.checks.map((c) => `  ${MARK[c.status]}  ${c.title.padEnd(width)}  ${c.detail}`),
    ...(report.linksLeft === undefined ? [] : [`  ${report.linksLeft} renewals left`]),
  ];
}

export function receiptLine(what: string, receipt: Receipt, network: string): string {
  const link = receipt.ledger ? `  https://stellar.expert/explorer/${network}/tx/${receipt.hash}` : '';
  return `${receipt.ok ? 'ok  ' : 'FAIL'}  ${what}${receipt.ok ? '' : `: ${receipt.code}`}${link}`;
}

/** Stroops to a plain decimal, without trailing zeros. */
export function amountText(stroops: bigint): string {
  const fraction = String(stroops % 10_000_000n).padStart(7, '0').replace(/0+$/, '');
  return `${stroops / 10_000_000n}${fraction && `.${fraction}`}`;
}

export function parseAmount(text: string): bigint | undefined {
  const match = /^(\d+)(?:\.(\d{1,7}))?$/.exec(text);
  return match ? BigInt(match[1]!) * 10_000_000n + BigInt((match[2] ?? '').padEnd(7, '0')) : undefined;
}
