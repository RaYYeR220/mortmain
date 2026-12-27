import { rpc, type Asset, type Keypair } from '@stellar/stellar-sdk';
import { LocalStorageAdapter, SmartAccountKit, type TransactionResult } from 'smart-account-kit';
import { patient, type Network, type Receipt } from 'mortmain-sdk';

// The kit makes servers of its own.
patient(rpc.Server.prototype);

/** OpenZeppelin smart account v0.8.0 and its passkey verifier, as the kit deploys them on testnet. */
const ACCOUNT_CODE = 'c514d35ea67eaea9bfc1fb3327854c0c06111bc1ddebd4fe217c504c1004b9e1';
const VERIFIER = 'CC7EKIHQP3TN4CARQDND6CEOY2UXLWWC2X5GHTD5NLAT7BG5GPZIOM3F';

export const passkeysWork = (): boolean => typeof PublicKeyCredential !== 'undefined' && window.isSecureContext;

const kitFor = (net: Network, payer: Keypair) =>
  new SmartAccountKit({
    rpcUrl: net.rpcUrl,
    networkPassphrase: net.passphrase,
    accountWasmHash: ACCOUNT_CODE,
    webauthnVerifierAddress: VERIFIER,
    deployerSecret: payer.secret(),
    rpId: location.hostname,
    allowedOrigins: [location.origin],
    storage: new LocalStorageAdapter('mortmain-wallet'),
    indexerUrl: false,
  });

const toReceipt = (r: TransactionResult | undefined): Receipt => {
  if (!r) return { ok: false, hash: '', code: 'not_submitted' };
  if (!r.success) return { ok: false, hash: r.hash ?? '', code: r.error.message };
  return { ok: true, hash: r.hash, ...(r.ledger !== undefined && { ledger: r.ledger }) };
};

/** A new smart wallet whose only signer is a passkey on this device. `payer` pays the fees. */
export async function createWallet(net: Network, payer: Keypair): Promise<{ address: string; receipt: Receipt }> {
  if (!passkeysWork()) throw new Error('This browser has no passkeys. Paste the address of a wallet you already have.');
  const { contractId, submitResult } = await kitFor(net, payer).createWallet('Mortmain', 'Test wallet', { autoSubmit: true });
  return { address: contractId, receipt: toReceipt(submitResult) };
}

/** A payment out of the wallet. Asks for the passkey. */
export async function payFromWallet(
  net: Network,
  payer: Keypair,
  o: { wallet: string; to: string; asset: Asset; stroops: bigint },
): Promise<Receipt> {
  const kit = kitFor(net, payer);
  const connected = await kit.connectWallet();
  if (connected?.contractId !== o.wallet) throw new Error('The passkey of this wallet is not in this browser.');
  return toReceipt(await kit.transfer(o.asset.contractId(net.passphrase), o.to, Number(o.stroops) / 1e7));
}
