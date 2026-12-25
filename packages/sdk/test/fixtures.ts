import { Asset, Networks } from '@stellar/stellar-sdk';
import { EVERY, LIFE, LINKS, floorFor, type Plan } from '../src/plan.js';

export const FORWARDER = 'CATTD2R36NVAN72T7ISOEVI24FUO3GZT22SYKKHI5XZPBJYJE6FGNMKL';
export const WASM = 'ab'.repeat(32);
export const ADDRESS = 'GC5LLWTKDEUQDRO4LRB7G5UAVUYFJD4IMNWLDXM7XWJDKZZ56CZJLOSF';
export const RECOVERY = 'GAOF37IFJOPU52IQIKFA2GF7XG25WDJBEOOQJRH42G2WTYQ4PKLHY7SR';
export const WALLET = 'CCLCHXWYTSBLVEXNR6Z57Q6WNRHKZVPMGRHLX6E466MAP3HEATHFH42Q';
export const USDC = new Asset('USDC', 'GBBD47IF6LWK7P7MDEVSCWR7DPUWV3NY3DTQEVFL4NAT4AQH3ZLLFLA5');
export const USDC_ID = USDC.contractId(Networks.TESTNET);
export const XLM_ID = Asset.native().contractId(Networks.TESTNET);

export function samplePlan(change: Partial<Plan> = {}): Plan {
  return {
    to: WALLET,
    tokens: [USDC_ID, XLM_ID],
    start: 6_441_900,
    every: EVERY,
    life: LIFE,
    links: LINKS,
    base: 6_442_900n << 32n,
    floor: floorFor(1),
    ...change,
  };
}
