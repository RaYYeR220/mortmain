import { Keypair } from '@stellar/stellar-sdk';
import { useEffect, useState } from 'react';
import type { Trip } from '../engine/journey.js';
import { assetOf } from '../engine/testnet.js';
import { client } from '../engine/visitor.js';

export interface Balances {
  exchange?: bigint;
  deposit?: bigint;
  wallet?: bigint;
}

/** Where the money is, read from the network again after every step. */
export function useBalances({ accounts, deposit, wallet, log }: Trip): Balances {
  const [balances, setBalances] = useState<Balances>({});
  const steps = log.length;
  useEffect(() => {
    if (!accounts) return;
    let current = true;
    const asset = assetOf(accounts);
    const read = (address: string | undefined) => (address ? client.balance(address, asset) : undefined);
    Promise.all([read(Keypair.fromSecret(accounts.exchange).publicKey()), read(deposit?.address), read(wallet?.address)]).then(
      ([exchange, onDeposit, inWallet]) => {
        if (!current) return;
        setBalances({
          ...(exchange !== undefined && { exchange }),
          ...(onDeposit !== undefined && { deposit: onDeposit }),
          ...(inWallet !== undefined && { wallet: inWallet }),
        });
      },
      () => {}, // The next step reads them again.
    );
    return () => {
      current = false;
    };
  }, [accounts, deposit?.address, wallet?.address, steps]);
  return balances;
}
