import { describe, expect, it } from 'vitest';
import { Account, Asset, type Operation } from '@stellar/stellar-sdk';
import { buildBirth, newPlan } from '../src/birth.js';
import { deriveChain, hashOf, toHex } from '../src/derive.js';
import { TESTNET } from '../src/network.js';
import { validatePlan, type Plan } from '../src/plan.js';
import { ADDRESS, FORWARDER, RECOVERY, USDC, USDC_ID, WALLET, WASM, XLM_ID } from './fixtures.js';

const net = { ...TESTNET, forwarder: FORWARDER, wasmHash: WASM };
const assets = [USDC, Asset.native()];

function birth(exit?: Plan['exit']) {
  const plan = newPlan({ net, latestLedger: 999, to: WALLET, assets, schedule: { links: 3 }, ...(exit && { exit }) });
  const chain = deriveChain({ passphrase: net.passphrase, forwarder: FORWARDER, wasmHash: WASM, address: ADDRESS, plan });
  return { plan, chain, tx: buildBirth({ net, funder: new Account(RECOVERY, '5'), address: ADDRESS, assets, plan, chain }) };
}

describe('newPlan', () => {
  it('is valid and opens right away', () => {
    const { plan } = birth();
    expect(() => validatePlan(plan, FORWARDER)).not.toThrow();
    expect(plan).toMatchObject({ start: 1_000, tokens: [USDC_ID, XLM_ID], floor: 60_000_000n, base: 2_000n << 32n });
  });

  it('always accepts XLM, which anybody can send without asking', () => {
    const tokens = (list: Asset[]) => newPlan({ net, latestLedger: 999, to: WALLET, assets: list }).tokens;
    expect(tokens([USDC])).toEqual([USDC_ID, XLM_ID]);
    expect(tokens([Asset.native(), USDC])).toEqual([XLM_ID, USDC_ID]);
  });
});

describe('buildBirth', () => {
  it('kills the key last, inside the same transaction', () => {
    const { chain, tx } = birth({ key: RECOVERY, gap: 5_000_000 });
    expect(tx.operations.map((op) => op.type)).toEqual([
      'createAccount', 'changeTrust', 'bumpSequence', 'setOptions', 'setOptions', 'setOptions', 'setOptions',
    ]);
    const options = tx.operations.slice(3) as Operation.SetOptions[];
    const signers = options.slice(0, 3).map((op) => toHex((op.signer as { preAuthTx: Uint8Array }).preAuthTx));
    expect(signers).toEqual([chain.links[0]!.armTx, chain.links[1]!.signerTx!, chain.exitTx!].map(hashOf));
    expect(options[3]).toMatchObject({ masterWeight: 0, lowThreshold: 1, medThreshold: 1, highThreshold: 1 });
    expect(tx.operations.slice(1).every((op) => op.source === ADDRESS)).toBe(true);
  });

  it('starts with exactly the reserve and expires if it is delayed', () => {
    const { tx } = birth();
    expect((tx.operations[0] as Operation.CreateAccount).startingBalance).toBe('6.0000000');
    expect(tx.ledgerBounds).toEqual({ minLedger: 0, maxLedger: 1_120 });
  });
});
