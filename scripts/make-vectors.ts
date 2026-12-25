// Writes the golden vectors for derivation v1. Run only when the spec version changes.
import { writeFileSync } from 'node:fs';
import { Networks } from '@stellar/stellar-sdk';
import { deriveChain, hashOf } from 'mortmain-sdk';
import { ADDRESS, FORWARDER, RECOVERY, USDC_ID, WASM, XLM_ID, samplePlan } from '../packages/sdk/test/fixtures.js';

const plans = {
  'one token': samplePlan({ tokens: [USDC_ID] }),
  'two tokens': samplePlan({ tokens: [USDC_ID, XLM_ID] }),
  'two tokens and a recovery key': samplePlan({ exit: { key: RECOVERY, gap: 5_000_000 } }),
};

const vectors = Object.entries(plans).map(([name, plan]) => {
  const input = { passphrase: Networks.TESTNET, forwarder: FORWARDER, wasmHash: WASM, address: ADDRESS, plan };
  const chain = deriveChain(input);
  const links = [0, 1, 2, 455].map((k) => {
    const { signerTx, armTx } = chain.links[k]!;
    return [k, { ...(signerTx && { signerTx: hashOf(signerTx) }), armTx: hashOf(armTx) }];
  });
  return {
    name,
    input: { ...input, plan: { ...plan, base: String(plan.base), floor: String(plan.floor) } },
    links: Object.fromEntries(links),
    ...(chain.exitTx && { exitTx: hashOf(chain.exitTx) }),
    digest: chain.digest,
  };
});

writeFileSync(new URL('../packages/sdk/vectors/v1.json', import.meta.url), `${JSON.stringify(vectors, null, 2)}\n`);
console.log(vectors.map((v) => `${v.digest}  ${v.name}`).join('\n'));
