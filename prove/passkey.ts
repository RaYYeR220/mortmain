import { createHash, createPublicKey, generateKeyPairSync, sign, type KeyObject } from 'node:crypto';
import { Asset, Keypair, rpc } from '@stellar/stellar-sdk';
import { SmartAccountKit, type TransactionResult } from 'smart-account-kit';
import { patient, relayer, type Client, type Receipt } from 'mortmain-sdk';

// The kit makes servers of its own.
patient(rpc.Server.prototype);

/** OpenZeppelin smart account v0.8.0 and its passkey verifiers, as deployed by the wallet kit. */
const ACCOUNT_CODE = 'c514d35ea67eaea9bfc1fb3327854c0c06111bc1ddebd4fe217c504c1004b9e1';
const VERIFIERS = {
  testnet: 'CC7EKIHQP3TN4CARQDND6CEOY2UXLWWC2X5GHTD5NLAT7BG5GPZIOM3F',
  mainnet: 'CB7HENHJ7NF34I5FFXQK7D5I3WWQRGB5O5XO77D3NXMT7LM7LOKRQ5YR',
};
const RP_ID = 'localhost';

type WebAuthn = NonNullable<ConstructorParameters<typeof SmartAccountKit>[0]['webAuthn']>;

/** A passkey without a fingerprint reader: the same P-256 key and the same messages, held in memory. */
function softwarePasskey(privateKey: KeyObject): WebAuthn {
  const sha256 = (data: Uint8Array | string) => createHash('sha256').update(data).digest();
  const publicKey = createPublicKey(privateKey).export({ type: 'spki', format: 'der' });
  const id = sha256(publicKey).toString('base64url');
  const clientData = (type: string, challenge: string) =>
    Buffer.from(JSON.stringify({ type, challenge, origin: `https://${RP_ID}`, crossOrigin: false }));
  const present = Buffer.from([0x05]); // the user is there and was verified
  const authenticatorData = Buffer.concat([sha256(RP_ID), present, Buffer.alloc(4)]);
  const common = { id, rawId: id, type: 'public-key' as const, clientExtensionResults: {} };

  return {
    startRegistration: async ({ optionsJSON }) => ({
      ...common,
      response: {
        clientDataJSON: clientData('webauthn.create', optionsJSON.challenge).toString('base64url'),
        attestationObject: '',
        publicKey: publicKey.toString('base64url'),
      },
    }),
    startAuthentication: async ({ optionsJSON }) => {
      const data = clientData('webauthn.get', optionsJSON.challenge);
      const signature = sign('sha256', Buffer.concat([authenticatorData, sha256(data)]), privateKey);
      return {
        ...common,
        response: {
          clientDataJSON: data.toString('base64url'),
          authenticatorData: authenticatorData.toString('base64url'),
          signature: signature.toString('base64url'),
        },
      };
    },
  };
}

export interface PasskeyWallet {
  address: string;
  deployed: Receipt;
  /** Signed by the passkey, checked by the wallet contract. */
  pay: (to: string, asset: Asset, amount: number) => Promise<Receipt>;
}

const toReceipt = (r: TransactionResult): Receipt =>
  r.success ? { ok: true, hash: r.hash, ledger: r.ledger ?? 1 } : { ok: false, hash: r.hash ?? '', code: r.error.message };

/** Creates a real smart wallet, controlled by nothing but the passkey. `payer` only pays the fees. */
export async function createPasskeyWallet(
  client: Client,
  payer: Keypair,
  key: KeyObject = generateKeyPairSync('ec', { namedCurve: 'P-256' }).privateKey,
): Promise<PasskeyWallet> {
  const { name, rpcUrl, passphrase } = client.net;
  if (name === 'private') throw new Error('The wallet contracts are only on testnet and mainnet.');
  const kit = new SmartAccountKit({
    rpcUrl,
    networkPassphrase: passphrase,
    accountWasmHash: ACCOUNT_CODE,
    webauthnVerifierAddress: VERIFIERS[name],
    deployerSecret: payer.secret(),
    rpId: RP_ID,
    allowedOrigins: [`https://${RP_ID}`],
    webAuthn: softwarePasskey(key),
    indexerUrl: false,
    timeoutInSeconds: 120,
  });
  Object.assign(kit, { relayer: relayer(client, payer) }); // Its settings only take the URL of a server.
  const { contractId, submitResult } = await kit.createWallet('Mortmain proof', 'proof', { autoSubmit: true, forceMethod: 'relayer' });
  return {
    address: contractId,
    deployed: toReceipt(submitResult!),
    pay: async (to, asset, amount) => toReceipt(await kit.transfer(asset.contractId(passphrase), to, amount)),
  };
}
