import type { Receipt } from 'mortmain-sdk';

export interface Claim {
  lane: string;
  claim: string;
  expected: string;
  got: string;
  ok: boolean;
  tx?: string;
}

const explorer = (hash: string) => `https://stellar.expert/explorer/testnet/tx/${hash}`;

/** Collects claims and prints each one the moment it is decided. */
export class Report {
  readonly claims: Claim[] = [];
  readonly notes: string[] = [];
  private readonly started = Date.now();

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
    if (receipt?.ledger) claim.tx = explorer(receipt.hash);
    this.claims.push(claim);
    const time = `${this.seconds()}s`.padStart(4);
    const got = claim.ok ? claim.got : `${claim.got}, expected ${claim.expected}`;
    console.log(`${time}  ${claim.ok ? 'pass' : 'MISS'}  ${claim.lane.padEnd(8)} ${claim.claim}: ${got}`);
    if (claim.tx) console.log(`${' '.repeat(21)}${claim.tx}`);
    return claim.ok;
  }
}

export type Lane = ReturnType<Report['lane']>;
