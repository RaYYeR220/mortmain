import {
  Account,
  Address,
  Operation,
  Transaction,
  TransactionBuilder,
  hash,
  nativeToScVal,
  xdr,
  type Keypair,
} from '@stellar/stellar-sdk';
import { planToScVal, validatePlan, type Plan } from './plan.js';
import { armFee, armTransactionData } from './resources.js';

const I128_MAX = (1n << 127n) - 1n;
/** The recovery transaction sits far above every link, so using it ends the chain. */
const EXIT_OFFSET = 1n << 24n;

export interface DeriveInput {
  passphrase: string;
  forwarder: string;
  /** sha256 of the forwarder's wasm, hex. */
  wasmHash: string;
  address: string;
  plan: Plan;
}

export interface Link {
  index: number;
  /** First ledger at which the link can be used. */
  opensAt: number;
  /** Last ledger at which the renewed allowance is valid. */
  until: number;
  /** Swaps the account's signers to this link. The first link has none: birth does it. */
  signerTx?: Transaction;
  /** Renews the allowance. */
  armTx: Transaction;
}

export interface Chain {
  input: DeriveInput;
  links: Link[];
  exitTx?: Transaction;
  /** sha256 over every transaction hash in order. Two equal digests mean two equal chains. */
  digest: string;
}

export const toHex = (bytes: Uint8Array): string =>
  Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');

export const hashOf = (tx: { hash(): Uint8Array }): string => toHex(tx.hash());

/** Rebuilds a transaction with an exact fee. The builder refuses fees below the network minimum. */
export function withFee(tx: Transaction, fee: number, passphrase: string): Transaction {
  const envelope = tx.toEnvelope() as xdr.TransactionEnvelopeTx;
  const { sourceAccount, seqNum, cond, memo, operations, ext } = envelope.v1.tx;
  return new Transaction(
    xdr.TransactionEnvelope.envelopeTypeTx(
      new xdr.TransactionV1Envelope({
        tx: new xdr.Transaction({ sourceAccount, fee, seqNum, cond, memo, operations, ext }),
        signatures: [],
      }),
    ),
    passphrase,
  );
}

/** A signed copy. Chains are shared between callers, so their transactions stay as derived. */
export function withSignature(tx: Transaction, key: Keypair): Transaction {
  const copy = new Transaction(tx.toEnvelope(), tx.networkPassphrase);
  copy.sign(key);
  return copy;
}

const addSigner = (tx: Transaction) => Operation.setOptions({ signer: { preAuthTx: tx.hash(), weight: 1 } });
const dropSigner = (tx: Transaction) => Operation.setOptions({ signer: { preAuthTx: tx.hash(), weight: 0 } });

/** A transaction of the address itself that opens at `opensAt` and never closes. */
export function addressTx(o: {
  address: string;
  passphrase: string;
  sequence: bigint;
  opensAt: number;
  /** Lowest account sequence it accepts. Any value below the account's own works the same. */
  minSequence?: bigint;
}) {
  const tx = new TransactionBuilder(new Account(o.address, String(o.sequence - 1n)), {
    fee: '100',
    networkPassphrase: o.passphrase,
  })
    .setTimeout(0)
    .setMinAccountSequence(String(o.minSequence ?? 0n));
  return o.opensAt > 0 ? tx.setLedgerbounds(o.opensAt, 0) : tx;
}

/**
 * The four ends an allowance may get, longest first: all of `life`, three quarters,
 * half, or a quarter. The forwarder takes the longest one the network allows that day.
 */
export function lifetimes(until: number, life: number): number[] {
  return [0, 1, 2, 3].map((quarters) => Math.max(0, until - Math.floor(life / 4) * quarters));
}

/** The `arm` call, its authorisation and its limits, built from public data alone. */
export function buildArmTx(
  input: DeriveInput,
  o: { sequence: bigint; opensAt: number; until: number; minSequence?: bigint },
): Transaction {
  const { address, forwarder, passphrase, plan } = input;
  const from = new Address(address).toScVal();
  const u32 = (n: number) => nativeToScVal(n, { type: 'u32' });
  const args = [from, planToScVal(plan), u32(o.until)];
  const call = (contract: string, functionName: string, callArgs: xdr.ScVal[]) =>
    xdr.SorobanAuthorizedFunction.sorobanAuthorizedFunctionTypeContractFn(
      new xdr.InvokeContractArgs({
        contractAddress: new Address(contract).toScAddress(),
        functionName,
        args: callArgs,
      }),
    );
  const approve = [from, new Address(forwarder).toScVal(), nativeToScVal(I128_MAX, { type: 'i128' })];
  const auth = new xdr.SorobanAuthorizationEntry({
    credentials: xdr.SorobanCredentials.sorobanCredentialsSourceAccount(),
    rootInvocation: new xdr.SorobanAuthorizedInvocation({
      function: call(forwarder, 'arm', args),
      subInvocations: lifetimes(o.until, plan.life).flatMap((until) =>
        plan.tokens.map(
          (token) =>
            new xdr.SorobanAuthorizedInvocation({
              function: call(token, 'approve', [...approve, u32(until)]),
              subInvocations: [],
            }),
        ),
      ),
    }),
  });
  const tx = addressTx({ address, passphrase, ...o })
    .addOperation(Operation.invokeContractFunction({ contract: forwarder, function: 'arm', args, auth: [auth] }))
    .setSorobanData(
      armTransactionData({ forwarder, address, wasmHash: input.wasmHash, tokens: plan.tokens }),
    )
    .build();
  return withFee(tx, armFee(plan.tokens.length), passphrase);
}

/**
 * Rebuilds the whole renewal chain of an address. Throws a PlanError for a plan
 * that could not work.
 *
 * Every transaction is authorised by its hash being a signer of the account, so
 * there are no signatures to store: anyone can recompute and submit them.
 */
export function deriveChain(input: DeriveInput): Chain {
  const { address, passphrase, plan } = input;
  // Plans read from the chain can be anyone's, so nothing is built before this.
  validatePlan(plan, input.forwarder);
  const opensAt = (k: number) => plan.start + k * plan.every;
  const links: Link[] = Array.from({ length: plan.links }, (_, k) => ({
    index: k,
    opensAt: opensAt(k),
    until: opensAt(k) + plan.life,
    armTx: buildArmTx(input, {
      sequence: plan.base + BigInt(2 * k + 2),
      opensAt: opensAt(k),
      until: opensAt(k) + plan.life,
    }),
  }));

  // Each signer transaction commits to the next one, so they are built from the end.
  for (let k = plan.links - 1; k >= 1; k--) {
    const link = links[k]!;
    const next = links[k + 1]?.signerTx;
    const tx = addressTx({ address, passphrase, sequence: plan.base + BigInt(2 * k + 1), opensAt: link.opensAt })
      .addOperation(dropSigner(links[k - 1]!.armTx))
      .addOperation(addSigner(link.armTx));
    if (next) tx.addOperation(addSigner(next));
    link.signerTx = withFee(tx.build(), 0, passphrase);
  }

  const chain: Chain = { input, links, digest: '' };
  if (plan.exit) {
    const tx = addressTx({ address, passphrase, sequence: plan.base + EXIT_OFFSET, opensAt: 0 })
      .setMinAccountSequenceLedgerGap(plan.exit.gap)
      // Without this, any stranger could end a chain that rested for long enough.
      .setExtraSigners([plan.exit.key])
      .addOperation(Operation.setOptions({ signer: { ed25519PublicKey: plan.exit.key, weight: 1 } }))
      .build();
    chain.exitTx = withFee(tx, 0, passphrase);
  }

  const hashes = links.flatMap((l) => (l.signerTx ? [l.signerTx.hash(), l.armTx.hash()] : [l.armTx.hash()]));
  if (chain.exitTx) hashes.push(chain.exitTx.hash());
  const all = new Uint8Array(hashes.length * 32);
  hashes.forEach((h, i) => all.set(h, i * 32));
  chain.digest = toHex(hash(all as Parameters<typeof hash>[0]));
  return chain;
}
