import type { AuditReport, Receipt, Status } from 'mortmain-sdk';

const MARK: Record<Status, string> = { pass: 'ok  ', warn: 'note', fail: 'FAIL', unknown: '??  ' };

const plain = (_: string, value: unknown) => (typeof value === 'bigint' ? String(value) : value);
export const toJson = (value: unknown) => JSON.stringify(value, plain, 2);
export const toJsonLine = (value: unknown) => JSON.stringify(value, plain);

/** What the codes mean that people actually run into. */
const MEANING: Record<string, string> = {
  allowance_error: 'its permission to deliver has run out, renew the address first',
  balance_frozen: 'the issuer has frozen a balance',
  trustline_missing: 'an account does not accept this token',
  invoke_host_function_trapped: 'the contract stopped, normally because too little XLM would stay for the reserve',
  low_reserve: 'the address holds less XLM than the network now asks for',
  over_fixed_limits: 'the network now needs more for it than was fixed when the address was opened',
  storage_expired: 'the forwarder was archived, "mortmain keep --once" brings it back',
  tx_insufficient_balance: 'the payer has too little XLM',
  tx_no_account: 'the payer does not exist',
  tx_too_early: 'its time has not come',
  timed_out: 'the network did not decide within a minute',
};

export function reportLines(report: AuditReport): string[] {
  const width = Math.max(0, ...report.checks.map((c) => c.title.length));
  return [
    `${report.address}  ${report.verdict.toUpperCase()} on ${report.network}`,
    report.summary,
    ...report.checks.map((c) => `  ${MARK[c.status]}  ${c.title.padEnd(width)}  ${c.detail}`),
  ];
}

export function receiptLine(what: string, receipt: Receipt, network: string): string {
  const explorer = network === 'mainnet' ? 'public' : network;
  const link = receipt.ledger ? `  https://stellar.expert/explorer/${explorer}/tx/${receipt.hash}` : '';
  const meaning = MEANING[receipt.code ?? ''];
  return `${receipt.ok ? 'ok  ' : 'FAIL'}  ${what}${receipt.ok ? '' : `: ${receipt.code}`}${meaning ? ` (${meaning})` : ''}${link}`;
}

export function parseAmount(text: string): bigint | undefined {
  const match = /^(\d+)(?:\.(\d{1,7}))?$/.exec(text);
  return match ? BigInt(match[1]!) * 10_000_000n + BigInt((match[2] ?? '').padEnd(7, '0')) : undefined;
}
