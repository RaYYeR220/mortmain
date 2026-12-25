import { Account, Address, Keypair, Operation, TransactionBuilder, nativeToScVal, rpc, type Transaction, type xdr } from '@stellar/stellar-sdk';
import { usdc, type Client, type Receipt } from 'mortmain-sdk';

export type Theft = 'take' | 'revive' | 'approve' | 'delete';

export interface Attempt {
  receipt: Receipt;
  /** The signed transaction, so that anybody can send it again with their own tools. */
  xdr: string;
}

/** Signs a theft with the address's real private key and sends it to the network. */
export async function attempt(client: Client, theft: Theft, o: { deadKey: string; thief: string }): Promise<Attempt> {
  const { net } = client;
  const key = Keypair.fromSecret(o.deadKey);
  const address = key.publicKey();
  const [account, held, ledger] = await Promise.all([
    client.account(address),
    client.balance(address, usdc(net)),
    client.latestLedger(),
  ]);
  if (!account) throw new Error('That address does not exist on the network.');

  const all = `${held / 10_000_000n}.${String(held % 10_000_000n).padStart(7, '0')}`;
  const operations: Record<Theft, () => xdr.Operation> = {
    // An empty address still gets a real attempt: the signature is refused before any amount matters.
    take: () => Operation.payment({ destination: o.thief, asset: usdc(net), amount: held > 0n ? all : '1' }),
    revive: () => Operation.setOptions({ masterWeight: 1 }),
    approve: () =>
      Operation.invokeContractFunction({
        contract: usdc(net).contractId(net.passphrase),
        function: 'approve',
        args: [
          new Address(address).toScVal(),
          new Address(o.thief).toScVal(),
          nativeToScVal(10n ** 18n, { type: 'i128' }),
          nativeToScVal(ledger + 100_000, { type: 'u32' }),
        ],
      }),
    delete: () => Operation.accountMerge({ destination: o.thief }),
  };

  let tx: Transaction = new TransactionBuilder(new Account(address, String(account.sequence)), {
    fee: '100000',
    networkPassphrase: net.passphrase,
  }).addOperation(operations[theft]()).setTimeout(300).build();
  if (theft === 'approve') {
    const simulated = await client.rpc.simulateTransaction(tx);
    if (rpc.Api.isSimulationError(simulated)) throw new Error('The network could not rehearse this theft. Try again.');
    tx = rpc.assembleTransaction(tx, simulated).build();
  }
  tx.sign(key);
  return { receipt: await client.submit(tx), xdr: tx.toXdr() };
}
