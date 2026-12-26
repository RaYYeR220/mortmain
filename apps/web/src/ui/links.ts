export const REPO = 'https://github.com/RaYYeR220/mortmain';
const EXPLORER = 'https://stellar.expert/explorer/testnet';

export const txUrl = (hash: string) => `${EXPLORER}/tx/${hash}`;
export const addressUrl = (address: string) => `${EXPLORER}/${address.startsWith('C') ? 'contract' : 'account'}/${address}`;
