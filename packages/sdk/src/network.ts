import { Asset, Networks } from '@stellar/stellar-sdk';

export interface Network {
  name: 'testnet' | 'mainnet';
  passphrase: string;
  rpcUrl: string;
  horizonUrl: string;
  /** The forwarder contract this version of the spec is bound to. */
  forwarder: string;
  /** sha256 of the forwarder's wasm, hex. */
  wasmHash: string;
  /** Circle's USDC issuer. */
  usdcIssuer: string;
  /** Gives free test money. Testnet only. */
  friendbotUrl?: string;
}

/** The build in `artifacts/`, reproducible with `scripts/build-wasm.sh`. */
export const WASM_HASH = '9b27463195f9a7dc5cf8d48f92744241812e984d3b6e44b5bed67cbb9d62eec6';

export const TESTNET: Network = {
  name: 'testnet',
  passphrase: Networks.TESTNET,
  rpcUrl: 'https://soroban-testnet.stellar.org',
  horizonUrl: 'https://horizon-testnet.stellar.org',
  forwarder: 'CDQMHTRAE46LSQIJZEO7XRM7GBGZY2HMKYYHAQLY7GEPNCMMJBC3WZ54',
  wasmHash: WASM_HASH,
  usdcIssuer: 'GBBD47IF6LWK7P7MDEVSCWR7DPUWV3NY3DTQEVFL4NAT4AQH3ZLLFLA5',
  friendbotUrl: 'https://friendbot.stellar.org',
};

export const MAINNET: Network = {
  name: 'mainnet',
  passphrase: Networks.PUBLIC,
  rpcUrl: 'https://mainnet.sorobanrpc.com',
  horizonUrl: 'https://horizon.stellar.org',
  forwarder: '',
  wasmHash: WASM_HASH,
  usdcIssuer: 'GA5ZSEJYB37JRC5AVCIA5MOP4RHTM335X2KGX3IHOJAPP5RE34K4KZVN',
};

export const usdc = (net: Network) => new Asset('USDC', net.usdcIssuer);

/** Reads `XLM`, `USDC` or `CODE:ISSUER`. */
export function parseAsset(net: Network, text: string): Asset {
  if (text.toUpperCase() === 'XLM') return Asset.native();
  if (text.toUpperCase() === 'USDC') return usdc(net);
  const [code, issuer, ...rest] = text.split(':');
  if (!code || !issuer || rest.length > 0) throw new Error(`"${text}" is not an asset. Use XLM, USDC or CODE:ISSUER.`);
  return new Asset(code, issuer);
}

export const assetToString = (asset: Asset) => (asset.isNative() ? 'XLM' : `${asset.code}:${asset.issuer}`);
