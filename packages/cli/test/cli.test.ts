import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { fileURLToPath } from 'node:url';
import { Keypair } from '@stellar/stellar-sdk';
import { describe, expect, it } from 'vitest';
import { toDecimal } from 'mortmain-sdk';
import { run } from '../src/commands.js';
import { parseAmount, receiptLine, reportLines } from '../src/output.js';

const WALLET = 'CCLCHXWYTSBLVEXNR6Z57Q6WNRHKZVPMGRHLX6E466MAP3HEATHFH42Q';
const CLASSIC = 'GBBD47IF6LWK7P7MDEVSCWR7DPUWV3NY3DTQEVFL4NAT4AQH3ZLLFLA5';
/** A new key that holds nothing, so a test that reached the network would fail. */
const PAYER = Keypair.random().secret();

async function cli(args: string, env: NodeJS.ProcessEnv = { MORTMAIN_PAYER: PAYER }) {
  let out = '';
  let err = '';
  const code = await run(args.split(' ').filter(Boolean), {
    out: (t) => { out += t; },
    err: (t) => { err += t; },
    env,
  });
  return { code, out, err };
}

describe('help', () => {
  it('names every command', async () => {
    const { code, out } = await cli('--help');
    expect(code).toBe(0);
    for (const name of ['new', 'audit', 'derive', 'renew', 'sweep', 'keep', 'recover', 'send', 'resume']) {
      expect(out).toMatch(new RegExp(`^  ${name} `, 'm'));
    }
  });

  it('counts a missing command as wrong usage', async () => {
    expect((await cli('')).code).toBe(2);
  });

  it('keeps its exit code when nobody reads the output to the end', async () => {
    const entry = fileURLToPath(new URL('../src/index.ts', import.meta.url));
    const child = spawn(process.execPath, ['--import', 'tsx', entry], { stdio: ['ignore', 'pipe', 'ignore'] });
    child.stdout.destroy();
    expect(await once(child, 'exit')).toEqual([2, null]);
  });
});

describe('wrong usage exits 2 and says why, before touching the network', () => {
  const cases: [string, RegExp][] = [
    ['fly', /no command "fly"/],
    ['constructor', /no command "constructor"/],
    ['audit', /G-address is missing/],
    [`audit ${WALLET}`, /not a valid G-address/],
    [`audit ${CLASSIC.slice(0, -1)}4`, /not a valid G-address/],
    [`audit ${CLASSIC} ${CLASSIC}`, /Too many arguments/],
    [`audit ${CLASSIC} --network futurenet`, /not a network/],
    ['new', /--to is missing/],
    [`new --to ${WALLET} --colour red`, /--colour/],
    [`send --to ${CLASSIC} --from ${WALLET}`, /--amount is missing/],
    [`send --to ${CLASSIC} --from ${WALLET} --amount 1.23456789`, /not an amount/],
    [`send --to ${CLASSIC} --from ${WALLET} --amount 1 --memo a --memo-id 1`, /either --memo or --memo-id/],
    [`send --to ${CLASSIC} --from ${WALLET} --amount 1`, /lose a payment without a memo/],
    [`keep ${CLASSIC} --interval 0`, /whole number above zero/],
    [`keep ${CLASSIC} --at-least 1,5`, /not an amount/],
    [`audit ${CLASSIC} --amount 5`, /"audit" has no option --amount/],
    [`new --to ${WALLET} --exit-gap 5000000`, /--exit-gap needs --exit-key/],
    [`new --to ${WALLET} --exit-key ${CLASSIC}`, /--exit-gap is missing/],
    [`recover ${CLASSIC}`, /MORTMAIN_RECOVERY/],
  ];
  it.each(cases)('%s', async (args, message) => {
    const { code, err } = await cli(args);
    expect(err).toMatch(message);
    expect(code).toBe(2);
  });

  it('never repeats a malformed payer key', async () => {
    for (const [command, name] of [['renew', 'MORTMAIN_PAYER'], ['recover', 'MORTMAIN_RECOVERY']]) {
      const { code, err, out } = await cli(`${command} ${CLASSIC}`, { [name!]: `${PAYER}X` });
      expect(code).toBeGreaterThan(0);
      expect(out + err).not.toContain(PAYER);
    }
  });
});

describe('what an audit prints', () => {
  it('names the network, because the same address can have a working key on another one', () => {
    const report = { address: 'GABC', network: 'testnet', verdict: 'sound', summary: 'Every check passed.', checks: [], ledger: 1 } as const;
    expect(reportLines({ ...report, checks: [] })[0]).toBe('GABC  SOUND on testnet');
  });
});

describe('links to the explorer', () => {
  it.each([['mainnet', 'public'], ['testnet', 'testnet']])('for %s go to %s', (network, name) => {
    expect(receiptLine('sweep', { ok: true, hash: 'ab', ledger: 7 }, network)).toContain(`https://stellar.expert/explorer/${name}/tx/ab`);
  });
});

describe('amounts', () => {
  it.each([['25', 250_000_000n], ['0.0000001', 1n], ['1.5', 15_000_000n], ['1000000', 10_000_000_000_000n]])(
    'reads and prints %s',
    (text, stroops) => {
      expect(parseAmount(text)).toBe(stroops);
      expect(toDecimal(stroops)).toBe(text);
    },
  );
  it.each(['', '-1', '1,5', '1e3', '.5', '1.', '0x10', '1.00000001'])('refuses "%s"', (text) => {
    expect(parseAmount(text)).toBeUndefined();
  });
});
