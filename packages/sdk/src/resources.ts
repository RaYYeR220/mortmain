import { Address, Contract, SorobanDataBuilder, nativeToScVal, xdr } from '@stellar/stellar-sdk';

/**
 * Most a renewal may cost, in stroops. Its sponsor has to have that much, 10 XLM for two
 * tokens, and gets the unused part back. Rent is what grows, up to ten times until the network's state is full.
 */
export const armFee = (tokens: number): number => 40_000_000 + 30_000_000 * tokens;

const symbol = (s: string) => nativeToScVal(s, { type: 'symbol' });

function contractData(
  contract: string,
  key: xdr.ScVal,
  durability: xdr.ContractDataDurability,
): xdr.LedgerKey {
  return xdr.LedgerKey.contractData(
    new xdr.LedgerKeyContractData({ contract: new Address(contract).toScAddress(), key, durability }),
  );
}

export const instanceKey = (contract: string): xdr.LedgerKey => new Contract(contract).getFootprint();

export const codeKey = (wasmHash: string): xdr.LedgerKey =>
  xdr.LedgerKey.contractCode(new xdr.LedgerKeyContractCode({ hash: wasmHash }));

/** Where the forwarder keeps the plan of an address. */
export const planKey = (forwarder: string, address: string): xdr.LedgerKey =>
  contractData(
    forwarder,
    xdr.ScVal.scvVec([symbol('Plan'), new Address(address).toScVal()]),
    xdr.ContractDataDurability.persistent,
  );

/** Where a token contract keeps the forwarder's allowance over an address. */
export const allowanceKey = (token: string, address: string, forwarder: string): xdr.LedgerKey =>
  contractData(
    token,
    xdr.ScVal.scvVec([
      symbol('Allowance'),
      xdr.ScVal.scvMap([
        new xdr.ScMapEntry({ key: symbol('from'), val: new Address(address).toScVal() }),
        new xdr.ScMapEntry({ key: symbol('spender'), val: new Address(forwarder).toScVal() }),
      ]),
    ]),
    xdr.ContractDataDurability.temporary,
  );

function byBytes(a: xdr.LedgerKey, b: xdr.LedgerKey): number {
  const x = a.toXdr('hex');
  const y = b.toXdr('hex');
  return x < y ? -1 : x > y ? 1 : 0;
}

export interface ArmFootprint {
  readOnly: xdr.LedgerKey[];
  readWrite: xdr.LedgerKey[];
}

export function armFootprint(o: {
  forwarder: string;
  wasmHash: string;
  address: string;
  tokens: string[];
}): ArmFootprint {
  return {
    readOnly: [instanceKey(o.forwarder), codeKey(o.wasmHash), ...o.tokens.map(instanceKey)].sort(byBytes),
    readWrite: [
      planKey(o.forwarder, o.address),
      ...o.tokens.map((t) => allowanceKey(t, o.address, o.forwarder)),
    ].sort(byBytes),
  };
}

/** Limits written into every renewal. Fixed by the spec, with room to spare over what a renewal uses. */
export function armResources(tokens: number) {
  return {
    instructions: 10_000_000 + 5_000_000 * tokens,
    diskReadBytes: 5_000,
    writeBytes: 5_000 + 2_000 * tokens,
  };
}

export function armTransactionData(o: Parameters<typeof armFootprint>[0]): xdr.SorobanTransactionData {
  const { readOnly, readWrite } = armFootprint(o);
  const r = armResources(o.tokens.length);
  return new SorobanDataBuilder()
    .setFootprint(readOnly, readWrite)
    .setResources(r.instructions, r.diskReadBytes, r.writeBytes)
    .setResourceFee(armFee(o.tokens.length))
    .build();
}
