import { mkdirSync, writeFileSync } from 'node:fs';
import type { Receipt } from 'mortmain-sdk';

export interface Claim {
  lane: string;
  claim: string;
  expected: string;
  got: string;
  ok: boolean;
  tx?: string;
}

/** Collects claims and prints each one the moment it is decided. */
export class Report {
  readonly claims: Claim[] = [];
  readonly notes: string[] = [];
  private readonly started = Date.now();

  /** `explorer` is the page that shows a transaction, if there is one. */
  constructor(private readonly explorer?: string) {}

  seconds = () => Math.round((Date.now() - this.started) / 1_000);

  note(text: string): void {
    this.notes.push(text);
    console.log(`      note  ${text}`);
  }

  lane(name: string) {
    return {
      /** Compares a value. */
      same: (claim: string, expected: unknown, got: unknown, receipt?: Receipt) =>
        this.add({ lane: name, claim, expected: String(expected), got: String(got), ok: String(expected) === String(got) }, receipt),
      /** The transaction has to go through. */
      works: (claim: string, receipt: Receipt) =>
        this.add({ lane: name, claim, expected: 'ok', got: receipt.ok ? 'ok' : (receipt.code ?? 'failed'), ok: receipt.ok }, receipt),
      /** The network has to refuse it, for exactly this reason. */
      refused: (claim: string, code: string, receipt: Receipt) =>
        this.add({ lane: name, claim, expected: code, got: receipt.ok ? 'IT WORKED' : (receipt.code ?? 'failed'), ok: !receipt.ok && receipt.code === code }, receipt),
    };
  }

  private add(claim: Claim, receipt?: Receipt): boolean {
    if (receipt?.ledger && this.explorer) claim.tx = `${this.explorer}${receipt.hash}`;
    this.claims.push(claim);
    const time = `${this.seconds()}s`.padStart(4);
    const got = claim.ok ? claim.got : `${claim.got}, expected ${claim.expected}`;
    console.log(`${time}  ${claim.ok ? 'pass' : 'MISS'}  ${claim.lane.padEnd(8)} ${claim.claim}: ${got}`);
    if (claim.tx) console.log(`${' '.repeat(21)}${claim.tx}`);
    return claim.ok;
  }
}

export type Lane = ReturnType<Report['lane']>;

/** Runs all lanes at once. One that breaks counts as a missed claim and stops no other. */
export async function runLanes<W extends { report: Report }>(world: W, lanes: Record<string, (w: W) => Promise<void>>): Promise<void> {
  await Promise.all(
    Object.entries(lanes).map(([name, lane]) =>
      lane(world).catch((e: Error) => world.report.lane(name).same('ran to the end', 'yes', e.message)),
    ),
  );
}

/** Prints the total, writes everything down and sets the exit code. */
export function finish(report: Report, file: URL, about: Record<string, string>): void {
  const missed = report.claims.filter((c) => !c.ok).length;
  const passed = report.claims.length - missed;
  const seconds = report.seconds();
  console.log(`\n${passed} of ${report.claims.length} claims hold, ${missed} do not. ${seconds} seconds.`);
  mkdirSync(new URL('.', file), { recursive: true });
  const summary = { ...about, date: new Date().toISOString(), seconds, passed, missed };
  writeFileSync(file, `${JSON.stringify({ ...summary, notes: report.notes, claims: report.claims }, null, 2)}\n`);
  process.exitCode = missed === 0 ? 0 : 1;
}
