# /// script
# requires-python = ">=3.10"
# dependencies = ["stellar-sdk>=13,<15"]
# ///
"""A second implementation of the renewal chain, written from SPEC.md alone.

It shares no code with the SDK. If both get the same hashes, SPEC.md says everything.

    uv run packages/sdk/vectors/check.py
"""
import json
import sys
from hashlib import sha256
from pathlib import Path

from stellar_sdk import Address, Keypair, StrKey, scval
from stellar_sdk import xdr as X

PERSISTENT = X.ContractDataDurability.PERSISTENT
TEMPORARY = X.ContractDataDurability.TEMPORARY
symbol = scval.to_symbol
u32 = scval.to_uint32


def plan_value(plan: dict) -> X.SCVal:
    """Section 2: a map with its keys in alphabetical order."""
    exit_ = plan.get("exit")
    key = exit_ and StrKey.decode_ed25519_public_key(exit_["key"])
    fields = {
        "to": scval.to_address(plan["to"]),
        "tokens": scval.to_vec([scval.to_address(t) for t in plan["tokens"]]),
        "start": u32(plan["start"]),
        "every": u32(plan["every"]),
        "life": u32(plan["life"]),
        "links": u32(plan["links"]),
        "base": scval.to_uint64(int(plan["base"])),
        "floor": scval.to_int128(int(plan["floor"])),
        "exit": scval.to_vec(
            [symbol("After"), u32(exit_["gap"]), scval.to_bytes(key)] if exit_ else [symbol("None")]
        ),
    }
    entries = [X.SCMapEntry(symbol(name), fields[name]) for name in sorted(fields)]
    return X.SCVal(X.SCValType.SCV_MAP, map=X.SCMap(entries))


def data_key(contract: str, key: X.SCVal, durability: X.ContractDataDurability) -> X.LedgerKey:
    data = X.LedgerKeyContractData(Address(contract).to_xdr_sc_address(), key, durability)
    return X.LedgerKey(X.LedgerEntryType.CONTRACT_DATA, contract_data=data)


def instance_key(contract: str) -> X.LedgerKey:
    return data_key(contract, X.SCVal(X.SCValType.SCV_LEDGER_KEY_CONTRACT_INSTANCE), PERSISTENT)


def code_key(wasm_hash: str) -> X.LedgerKey:
    code = X.LedgerKeyContractCode(X.Hash(bytes.fromhex(wasm_hash)))
    return X.LedgerKey(X.LedgerEntryType.CONTRACT_CODE, contract_code=code)


def by_xdr(keys: list[X.LedgerKey]) -> list[X.LedgerKey]:
    return sorted(keys, key=lambda key: key.to_xdr_bytes())


def call(contract: str, function: str, args: list[X.SCVal]) -> X.InvokeContractArgs:
    return X.InvokeContractArgs(Address(contract).to_xdr_sc_address(), X.SCSymbol(function.encode()), args)


def authorised(args: X.InvokeContractArgs, below: list) -> X.SorobanAuthorizedInvocation:
    kind = X.SorobanAuthorizedFunctionType.SOROBAN_AUTHORIZED_FUNCTION_TYPE_CONTRACT_FN
    return X.SorobanAuthorizedInvocation(X.SorobanAuthorizedFunction(kind, contract_fn=args), below)


def ed25519(key: str) -> X.SignerKey:
    raw = X.Uint256(StrKey.decode_ed25519_public_key(key))
    return X.SignerKey(X.SignerKeyType.SIGNER_KEY_TYPE_ED25519, ed25519=raw)


def pre_authorised(tx_hash: bytes) -> X.SignerKey:
    return X.SignerKey(X.SignerKeyType.SIGNER_KEY_TYPE_PRE_AUTH_TX, pre_auth_tx=X.Uint256(tx_hash))


def set_signer(key: X.SignerKey, weight: int) -> X.Operation:
    options = X.SetOptionsOp(*[None] * 8, X.Signer(key, X.Uint32(weight)))
    return X.Operation(None, X.OperationBody(X.OperationType.SET_OPTIONS, set_options_op=options))


class Chain:
    """Section 3."""

    def __init__(self, given: dict):
        self.passphrase = given["passphrase"]
        self.address = given["address"]
        self.forwarder = given["forwarder"]
        self.plan = plan = given["plan"]
        self.base = int(plan["base"])
        self.tokens = plan["tokens"]
        self.me = scval.to_address(self.address)
        self.data = self.soroban_data(given["wasmHash"])

        links = plan["links"]
        self.arm = [self.arm_tx(k) for k in range(links)]
        self.signer: list[bytes | None] = [None] * (links + 1)
        for k in reversed(range(1, links)):
            self.signer[k] = self.signer_tx(k)
        self.exit = self.exit_tx() if plan.get("exit") else None

        chained = [self.arm[0]]
        for k in range(1, links):
            chained += [self.signer[k], self.arm[k]]
        self.digest = sha256(b"".join(chained + ([self.exit] if self.exit else []))).hexdigest()

    def opens_at(self, k: int) -> int:
        return self.plan["start"] + k * self.plan["every"]

    def soroban_data(self, wasm_hash: str) -> X.SorobanTransactionData:
        n = len(self.tokens)
        spender = scval.to_address(self.forwarder)
        pair = X.SCMap([X.SCMapEntry(symbol("from"), self.me), X.SCMapEntry(symbol("spender"), spender)])
        allowance = scval.to_vec([symbol("Allowance"), X.SCVal(X.SCValType.SCV_MAP, map=pair)])
        record = data_key(self.forwarder, scval.to_vec([symbol("Plan"), self.me]), PERSISTENT)
        footprint = X.LedgerFootprint(
            read_only=by_xdr([instance_key(c) for c in [self.forwarder, *self.tokens]] + [code_key(wasm_hash)]),
            read_write=by_xdr([record] + [data_key(t, allowance, TEMPORARY) for t in self.tokens]),
        )
        self.fee = 40_000_000 + 30_000_000 * n
        resources = X.SorobanResources(
            footprint, X.Uint32(10_000_000 + 5_000_000 * n), X.Uint32(5_000), X.Uint32(5_000 + 2_000 * n)
        )
        return X.SorobanTransactionData(X.SorobanTransactionDataExt(0), resources, X.Int64(self.fee))

    def tx_hash(self, sequence: int, operations: list, *, opens: int = 0, fee: int = 0, gap: int = 0,
                extra: tuple = (), data: X.SorobanTransactionData | None = None) -> bytes:
        always = X.TimePoint(X.Uint64(0))
        preconditions = X.PreconditionsV2(
            time_bounds=X.TimeBounds(always, always),
            ledger_bounds=X.LedgerBounds(X.Uint32(opens), X.Uint32(0)) if opens else None,
            min_seq_num=X.SequenceNumber(X.Int64(0)),
            min_seq_age=X.Duration(X.Uint64(0)),
            min_seq_ledger_gap=X.Uint32(gap),
            extra_signers=list(extra),
        )
        tx = X.Transaction(
            Keypair.from_public_key(self.address).xdr_muxed_account(),
            X.Uint32(fee),
            X.SequenceNumber(X.Int64(sequence)),
            X.Preconditions(X.PreconditionType.PRECOND_V2, v2=preconditions),
            X.Memo(X.MemoType.MEMO_NONE),
            operations,
            X.TransactionExt(1, soroban_data=data) if data else X.TransactionExt(0),
        )
        tagged = X.TransactionSignaturePayloadTaggedTransaction(X.EnvelopeType.ENVELOPE_TYPE_TX, tx=tx)
        network = X.Hash(sha256(self.passphrase.encode()).digest())
        return sha256(X.TransactionSignaturePayload(network, tagged).to_xdr_bytes()).digest()

    def arm_tx(self, k: int) -> bytes:
        until = self.opens_at(k) + self.plan["life"]
        quarter = self.plan["life"] // 4
        arm = call(self.forwarder, "arm", [self.me, plan_value(self.plan), u32(until)])
        approvals = [
            authorised(
                call(token, "approve", [self.me, scval.to_address(self.forwarder), scval.to_int128(2**127 - 1), u32(end)]),
                [],
            )
            for end in [max(0, until - quarter * i) for i in range(4)]
            for token in self.tokens
        ]
        credentials = X.SorobanCredentials(X.SorobanCredentialsType.SOROBAN_CREDENTIALS_SOURCE_ACCOUNT)
        function = X.HostFunction(X.HostFunctionType.HOST_FUNCTION_TYPE_INVOKE_CONTRACT, invoke_contract=arm)
        invoke = X.InvokeHostFunctionOp(
            function, [X.SorobanAuthorizationEntry(credentials, authorised(arm, approvals))]
        )
        body = X.OperationBody(X.OperationType.INVOKE_HOST_FUNCTION, invoke_host_function_op=invoke)
        return self.tx_hash(
            self.base + 2 * k + 2, [X.Operation(None, body)], opens=self.opens_at(k), fee=self.fee, data=self.data
        )

    def signer_tx(self, k: int) -> bytes:
        after = self.signer[k + 1]
        operations = [set_signer(pre_authorised(self.arm[k - 1]), 0), set_signer(pre_authorised(self.arm[k]), 1)]
        if after:
            operations.append(set_signer(pre_authorised(after), 1))
        return self.tx_hash(self.base + 2 * k + 1, operations, opens=self.opens_at(k))

    def exit_tx(self) -> bytes:
        key = ed25519(self.plan["exit"]["key"])
        return self.tx_hash(self.base + 2**24, [set_signer(key, 1)], gap=self.plan["exit"]["gap"], extra=(key,))


def matches(vector: dict) -> bool:
    chain = Chain(vector["input"])
    links = all(
        chain.arm[int(k)].hex() == link["armTx"] and (chain.signer[int(k)] or b"").hex() == link.get("signerTx", "")
        for k, link in vector["links"].items()
    )
    exit_ = chain.exit.hex() if chain.exit else None
    return links and exit_ == vector.get("exitTx") and chain.digest == vector["digest"]


if __name__ == "__main__":
    vectors = json.loads(Path(__file__).with_name("v1.json").read_text())
    results = {vector["name"]: matches(vector) for vector in vectors}
    for name, ok in results.items():
        print(f"{'same     ' if ok else 'DIFFERENT'}  {name}")
    sys.exit(0 if results and all(results.values()) else 1)
