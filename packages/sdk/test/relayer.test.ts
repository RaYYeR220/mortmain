import { expect, it } from 'vitest';
import { FeeBumpTransaction, Keypair, Operation, xdr, type Transaction } from '@stellar/stellar-sdk';
import { Client, type Receipt } from '../src/client.js';
import { deriveChain } from '../src/derive.js';
import { TESTNET } from '../src/network.js';
import { relayer } from '../src/relayer.js';
import { ADDRESS, FORWARDER, WASM, samplePlan } from './fixtures.js';

const net = { ...TESTNET, forwarder: FORWARDER, wasmHash: WASM };
const payer = Keypair.random();

/** A relayer whose client keeps what it would have sent. */
function relaying(receipt: Receipt) {
  const client = new Client(net);
  const sent: unknown[] = [];
  Object.assign(client, {
    submit: async (tx: unknown) => (sent.push(tx), receipt),
    prepareAndSubmit: async (_: Keypair, op: unknown) => (sent.push(op), receipt),
  });
  return { sent, relay: relayer(client, payer) };
}

it('wraps a signed transaction in one that offers more, without touching it', async () => {
  const inner = deriveChain({ ...net, address: ADDRESS, plan: samplePlan({ links: 2 }) }).links[1]!.signerTx as Transaction;
  const { sent, relay } = relaying({ ok: true, hash: 'outer' });
  expect(await relay.sendXdr(inner)).toEqual({ success: true, hash: 'outer' });
  const [bump] = sent as [FeeBumpTransaction];
  expect(bump).toBeInstanceOf(FeeBumpTransaction);
  expect(bump.innerTransaction.hash()).toEqual(inner.hash());
  expect(bump.feeSource).toBe(payer.publicKey());
});

it('passes on a call with exactly the signatures it was given', async () => {
  const func = xdr.HostFunction.hostFunctionTypeUploadContractWasm(new Uint8Array([1, 2, 3]) as never);
  const { sent, relay } = relaying({ ok: true, hash: 'call' });
  expect(await relay.send(func.toXdr('base64'), [])).toEqual({ success: true, hash: 'call' });
  expect((sent[0] as xdr.Operation).toXdr('base64')).toBe(Operation.invokeHostFunction({ func, auth: [] }).toXdr('base64'));
});

it('says why the network refused, and which transaction it was', async () => {
  const { relay } = relaying({ ok: false, hash: 'gone', code: 'tx_bad_seq' });
  const func = xdr.HostFunction.hostFunctionTypeUploadContractWasm(new Uint8Array([1]) as never);
  expect(await relay.send(func.toXdr('base64'), [])).toEqual({ success: false, error: 'tx_bad_seq', hash: 'gone' });
  expect(await relaying({ ok: false, hash: '', code: 'trustline_missing' }).relay.send(func.toXdr('base64'), []))
    .toEqual({ success: false, error: 'trustline_missing' });
});
