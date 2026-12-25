import { Networks } from '@stellar/stellar-sdk';

export interface Network {
  name: 'testnet' | 'mainnet';
  passphrase: string;
  rpcUrl: string;
  horizonUrl: string;
  /** The forwarder contract this version of the spec is bound to. */
  forwarder: string;
  /** sha256 of the forwarder's wasm, hex. */
  wasmHash: string;
}

export const WASM_HASH = '';

export const TESTNET: Network = {
  name: 'testnet',
  passphrase: Networks.TESTNET,
  rpcUrl: 'https://soroban-testnet.stellar.org',
  horizonUrl: 'https://horizon-testnet.stellar.org',
  forwarder: '',
  wasmHash: WASM_HASH,
};

export const MAINNET: Network = {
  name: 'mainnet',
  passphrase: Networks.PUBLIC,
  rpcUrl: 'https://mainnet.sorobanrpc.com',
  horizonUrl: 'https://horizon.stellar.org',
  forwarder: '',
  wasmHash: WASM_HASH,
};
