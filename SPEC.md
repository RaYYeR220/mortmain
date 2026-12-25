# Mortmain specification, version 1

This document is enough to write a second implementation. The reference is `packages/sdk`, the frozen test vectors are `packages/sdk/vectors/v1.json`. If this text and the vectors disagree, the vectors are right.

Amounts are in stroops, lifetimes in ledgers. All integers are exact; there are no floating point values anywhere.

## 1. Parts

| Part | What it is |
|---|---|
| Address | A classic account (`G...`) with master weight 0 and thresholds 1/1/1. Its only signers are hashes of transactions that were fixed at birth. |
| Wallet | A contract account (`C...`). The only place an address can send money to. |
| Forwarder | One shared Soroban contract without admin, upgrade or constructor. It holds an allowance over the address and can only move money to the wallet. |
| Plan | The public parameters of an address, stored by the forwarder. |
| Chain | The transactions that renew the allowance, computed from the plan. |

## 2. Plan

| Field | Type | Meaning |
|---|---|---|
| `to` | Address | the wallet |
| `tokens` | Vec\<Address\> | token contracts, 1 to 5, no repeats, order matters |
| `start` | u32 | ledger at which link 0 opens |
| `every` | u32 | ledgers between two links |
| `life` | u32 | ledgers one allowance lives |
| `links` | u32 | number of links, 1 to 1000 |
| `base` | u64 | sequence number the chain counts from |
| `floor` | i128 | XLM that always stays on the address |
| `exit` | enum | `None` or `After(gap: u32, key: BytesN<32>)` |

On chain it is a Soroban struct: a map with symbol keys in alphabetical order. `exit` is a vector starting with the symbol `None` or `After`.

Rules an implementation has to enforce before it builds anything:

- `to` is a contract address and not the forwarder.
- `links == 1`, or `life > 2 * every`. A renewal that never happens must not leave a gap.
- `start + links * every + life` fits into u32.
- `exit.gap > life`, if there is an exit.

Defaults: `every` = 1,382,400 (80 days at 5 seconds), `life` = 3,000,000 (about 173 days), `links` = 456 (100 years), `floor` = (5 + trustlines) × 5,000,000 + 10,000,000.

## 3. Chain

Input: network passphrase, forwarder id, sha256 of the forwarder's wasm, address, plan. Nothing else. No simulation, no clock, no secrets.

For link `k` from 0 to `links - 1`:

- `opensAt(k) = start + k * every`
- `until(k) = opensAt(k) + life`
- `ends(k) = [until(k), until(k) - q, until(k) - 2q]` with `q = floor(life / 4)`, never below 0

An allowance lives until the first of `ends(k)` that the network accepts on that day, or the last one if it accepts none. How long an entry may live is a network setting; if it is ever lowered, renewals fixed long ago keep working. Since `life > 2 * every`, even the shortest of the three reaches the next renewal.

Every transaction below has the address as its source, no memo, time bounds (0, 0), ledger bounds (`opensAt`, 0) and `minSeqNum` 0. Setting `minSeqNum` is what lets a link run after earlier ones were missed.

### 3.1 `armTx(k)`, sequence `base + 2k + 2`

One operation, `InvokeHostFunction`: `forwarder.arm(address, plan, until(k))`.

- Authorisation: one entry with source-account credentials. Root call `arm` with the same arguments; for each of the three `ends(k)`, one sub-call per token, in plan order: `token.approve(address, forwarder, 2^127 - 1, end)`. A renewal uses one of the three groups; an authorisation covers exact arguments, so the other two have to be signed as well.
- Read-only footprint: instance of the forwarder, its wasm code, instance of each token.
- Read-write footprint: the forwarder's persistent entry `[Symbol("Plan"), address]`; per token the temporary entry `[Symbol("Allowance"), {from: address, spender: forwarder}]`.
- Both lists are sorted by the XDR bytes of the keys.
- Resources for `n` tokens: instructions `2,000,000 + 1,000,000 n`, disk read bytes 1,000, write bytes `1,500 + 500 n`.
- Resource fee 50,000,000. The transaction fee is the same number.

### 3.2 `signerTx(k)`, for `k >= 1`, sequence `base + 2k + 1`, fee 0

`SetOptions` operations in this order:

1. signer `hash(armTx(k-1))`, weight 0
2. signer `hash(armTx(k))`, weight 1
3. signer `hash(signerTx(k+1))`, weight 1, unless `k` is the last link

Each commits to the next one, so the chain is built from the last link backwards.

### 3.3 `exitTx`, only with an exit, sequence `base + 2^24`, fee 0

No ledger bounds. `minSeqLedgerGap = gap`. One `SetOptions`: signer `key` (ed25519), weight 1.

### 3.4 Digest

`sha256` over the 32-byte hashes of all transactions in order: `armTx(0)`, `signerTx(1)`, `armTx(1)`, ..., then `exitTx` if there is one.

### 3.5 Who pays

The fees are chosen so that the address can never pay one. A `signerTx` bids 0 and an `armTx` bids exactly its resource fee; both are below the network minimum, so they are only valid inside a fee bump transaction paid by somebody else.

## 4. Birth

One transaction from a funder, valid for at most 120 ledgers after `start`, signed by the funder and the address's key. Operations, in this order:

1. `CreateAccount(address, floor)`
2. `ChangeTrust` for each classic token, in plan order, with the maximum limit
3. `BumpSequence(base)`
4. `SetOptions` signer `hash(armTx(0))`, weight 1
5. `SetOptions` signer `hash(signerTx(1))`, weight 1, if there is one
6. `SetOptions` signer `hash(exitTx)`, weight 1, if there is one
7. `SetOptions` master weight 0, thresholds 1/1/1

`base = (start + 1000) << 32`, which is above any sequence number the new account can start with. After this transaction the key has no power and can be published.

## 5. Running an address

A transaction may be submitted by anyone, inside a fee bump. At sequence `s` and ledger `l`, with `n` the last link whose `opensAt <= l`:

1. every `signerTx(k)` with `1 <= k <= n` and sequence above `s`, in order;
2. `armTx(n)`, if its sequence is above `s` and `until(n) > l`.

Allowances of links in between are skipped.

`forwarder.sweep(address, token, leave)` moves the balance to `plan.to`, except for `leave`, normally 0. For XLM at least `floor` always stays. Anyone may call it. `leave` is there for the day the network asks accounts for a larger reserve than `floor`. It also keeps the plan entry and the forwarder's instance in storage.

The code entry of the forwarder is shared by all addresses and has to be kept alive separately with `ExtendFootprintTTL`, by anyone. An archived entry makes a renewal fail and uses that link up, so restore first, then renew.

## 6. Audit

An address is sound only if all of this holds. Every item is checked against the network, not against what its creator says.

| Check | Rule |
|---|---|
| `key-dead` | master weight 0, thresholds 1/1/1 |
| `forwarder-code` | the forwarder runs wasm with the published sha256 |
| `plan-bound` | the stored plan passes the rules of section 2 |
| `signers-derived` | the account's signers are exactly the ones the chain leaves at its current sequence number, each with weight 1 |
| `nothing-attached` | no sponsored or sponsoring entries, no selling liabilities, and as many sub-entries as signers plus trustlines |
| `reserve` | balance >= `floor` >= the reserve the chain needs |
| `trustlines` | every classic token has an authorised trustline, and there are no others; clawback is a warning |
| `allowance-live` | every allowance is alive; a warning if it ran out and can be renewed, a failure if no link is left |
| `storage-ttl` | plan, instance and code live for more than 14 days; otherwise a warning |
| `born-clean` | see below |
| `recovery-exit` | a warning that names the key, if there is an exit |

`born-clean` exists because token allowances survive the deletion of an account. A dishonest creator could open the account, approve a thief, merge it away, and then perform a perfect birth. So the history is read from its oldest transaction:

- The first transaction that creates the account must have exactly the operations of section 4.
- Any earlier transaction in which the address (also under a muxed `M...` name) is a source fails the check. Transactions that merely mention it do not matter.
- The history must reach the start of the network, or go back further than an allowance can live (3,110,400 ledgers). Otherwise the result is "unknown", never "pass".

Signers after `u = sequence - base` steps, with `k = max(0, floor((u - 1) / 2))`: `hash(armTx(k))` unless `u == 2k + 2`; `hash(signerTx(k + 1))` if it exists; `hash(exitTx)` if it exists.

## 7. Courier

A courier is a one-shot account that carries one payment from a wallet to a classic account. It is born like an address (section 4), with other signers and `base = (start + 6) << 32`, valid until ledger `start + 6`.

| Transaction | Sequence | Opens at | Operations |
|---|---|---|---|
| `deliver` | base + 1 | start + 7 | payment with memo; trustline removal; merge into the funder |
| `payOnly` | base + 2 | start + 7 | payment with memo |
| `refund` | base + 3 | start + refundAfter | `arm` as in 3.1, with a one-link plan to the wallet |
| `close` | base + 4 | start + refundAfter + closeAfter | trustline removal; merge into the funder |

- `minSeqNum` is `salt mod base` for the first three. The salt is 53 random bits and keeps the hashes on the account from being guessed before use.
- `close` has `minSeqNum = base + 3`, so it is invalid until `refund` has run, and carries the salt as a numeric memo.
- `close` does not exist for XLM, because a merge would hand money that is still there to the funder.
- The plan of `refund` has `every` 0, `links` 1, `life` 3,000,000 and `floor` = the exact reserve.
- An account can only be merged when its sequence number is below `ledger << 32`. That is why `deliver` opens after ledger `start + 6`.
