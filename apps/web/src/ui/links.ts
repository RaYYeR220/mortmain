import { createContext } from 'react';

export const REPO = 'https://github.com/RaYYeR220/mortmain';

export type NetworkName = 'testnet' | 'mainnet';
/** Where the addresses on a page live. Decides which explorer they link to. */
export const OnNetwork = createContext<NetworkName>('testnet');

const explorer = (net: NetworkName) => `https://stellar.expert/explorer/${net === 'mainnet' ? 'public' : 'testnet'}`;

/** The only transactions this site gets through are on testnet: those on mainnet are refused thefts. */
export const txUrl = (hash: string) => `${explorer('testnet')}/tx/${hash}`;
export const addressUrl = (address: string, net: NetworkName) =>
  `${explorer(net)}/${address.startsWith('C') ? 'contract' : 'account'}/${address}`;
