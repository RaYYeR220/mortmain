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
| `links` | u32 | number of links, 1 to 3000 |
| `base` | u64 | sequence number the chain counts from |
| `floor` | i128 | XLM that always stays on the address |
| `exit` | enum | `None` or `After(gap: u32, key: BytesN<32>)` |

On chain it is a Soroban struct: a map with symbol keys in alphabetical order. `exit` is a vector starting with the symbol `None` or `After`.

Rules an implementation has to enforce before it builds anything:

- `to` is a contract address and not the forwarder.
- `links == 1`, or `life > 2 * every`. A renewal that never happens must not leave a gap.
- `life <= 4,000,000`. With a much longer one an address could work now and then accept no renewal for years.
- `start + links * every + life` fits into u32.
- When a plan is made with more than one link and a `life` above 3,110,399, the longest the network accepts today, then also `3 * floor(life / 4) > 2 * every`. Until the network allows more, that shorter lifetime of section 3 is the one that counts.
- `0 < base < 2^62`, `floor >= 0`.
- With an exit: `exit.key` is a valid public key and `exit.gap > life`.

When a plan is made, XLM is added to `tokens` if it is missing. Anybody can send XLM to a classic account, so it needs a way out. A plan without it is valid, and the audit warns about it.

Defaults: `every` = 1,382,400 (80 days at 5 seconds), `life` = 3,000,000 (about 173 days), `links` = 456 (100 years), `floor` = (5 + trustlines) × twice the network's base reserve on the day of birth, which is 5,000,000 today. The reserve a renewal needs is (4 + trustlines + 1 with an exit) × the base reserve. So the default still holds after the network doubles it.

## 3. Chain

Input: network passphrase, forwarder id, sha256 of the forwarder's wasm, address, plan. Nothing else. No simulation, no clock, no secrets.

For link `k` from 0 to `links - 1`:

- `opensAt(k) = start + k * every`
- `until(k) = opensAt(k) + life`
- `ends(k) = [until(k), until(k) - q, until(k) - 2q, until(k) - 3q]` with `q = floor(life / 4)`, never below 0

An allowance lives until the first of `ends(k)` that the network accepts on that day, or the last one if it accepts none. How long an entry may live is a network setting; if it is ever lowered, renewals fixed long ago keep working. Since `life > 2 * every`, the first three reach the next renewal. The fourth does not, so deliveries pause until then, but the network's own rules do not allow a limit below it: they ask for at least 1,054,080 ledgers, and `life / 4` is at most 1,000,000.

Every transaction below has the address as its source, no memo, time bounds (0, 0), ledger bounds (`opensAt`, 0) and `minSeqNum` 0. Where a transaction can run at any ledger, it has no ledger bounds at all, not (0, 0). Setting `minSeqNum` is what lets a link run after earlier ones were missed.

### 3.1 `armTx(k)`, sequence `base + 2k + 2`

One operation, `InvokeHostFunction`: `forwarder.arm(address, plan, until(k))`.

- Authorisation: one entry with source-account credentials. Root call `arm` with the same arguments; for each of the four `ends(k)`, one sub-call per token, in plan order: `token.approve(address, forwarder, 2^127 - 1, end)`. A renewal uses one of the four groups; an authorisation covers exact arguments, so the other three have to be signed as well.
- Read-only footprint: instance of the forwarder, its wasm code, instance of each token.
- Read-write footprint: the forwarder's persistent entry `[Symbol("Plan"), address]`; per token the temporary entry `[Symbol("Allowance"), {from: address, spender: forwarder}]`.
- Both lists are sorted by the XDR bytes of the keys.
- Resources for `n` tokens: instructions `10,000,000 + 5,000,000 n`, disk read bytes 5,000, write bytes `5,000 + 2,000 n`.
- Resource fee `40,000,000 + 30,000,000 n`. The transaction fee is the same number. What is not used goes back to whoever paid.

### 3.2 `signerTx(k)`, for `k >= 1`, sequence `base + 2k + 1`, fee 0

`SetOptions` operations in this order:

1. signer `hash(armTx(k-1))`, weight 0
2. signer `hash(armTx(k))`, weight 1
3. signer `hash(signerTx(k+1))`, weight 1, unless `k` is the last link

Each commits to the next one, so the chain is built from the last link backwards.

### 3.3 `exitTx`, only with an exit, sequence `base + 2^24`, fee 0

No ledger bounds. `minSeqLedgerGap = gap`. One extra signer, `key`, whose signature the network then demands. Without it any stranger could end the chain once `gap` has passed. One `SetOptions`: signer `key` (ed25519), weight 1.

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

A link that fails is used up, and a `signerTx` that fails ends the chain. So before submitting anything:

- restore whatever the renewal reads and is archived, and extend what could be archived within the hour: the forwarder's instance and code, the token instances, the plan entry;
- check that the address holds the reserve of section 2 at the base reserve of that day. The simulation of an RPC server assumes 0.5 XLM and does not notice;
- simulate `armTx(n)` and compare its fee, instructions, bytes read and written, and footprint with the fixed ones. An entry it would write has to be in the read-write part.

`forwarder.sweep(address, token, leave)` moves the balance to `plan.to`, except for `leave`, normally 0. For XLM at least `floor` always stays. Anyone may call it.

When XLM is delivered from a chain with more than one link, `sweep` also moves a quarter of what stays, rounded up, from the address to itself. That has no effect, except that the network refuses it unless the other three quarters cover the reserve of that day. The next renewal adds one entry to at least three existing ones, so this proves that enough stays for it. So whenever `floor` is below 4/3 of what the account has to keep that day, (2 + its sub-entries) × the base reserve, `leave` has to be at least those 4/3, or the delivery fails.

The same check of the reserve belongs before `exitTx`: with too little XLM it is used up and the address is locked for good.

**Storage.** `arm` extends the plan entry and the token instances, `sweep` the plan entry and the forwarder's instance, each to 3,000,000 ledgers once 518,400 of them are gone. The code of the forwarder is shared by all addresses and costs far more, so each `sweep` pays for one day of it at most. Anyone can extend any of this with `ExtendFootprintTTL`.

## 6. Audit

An address is sound only if all of this holds. Every item is checked against the network, not against what its creator says.

| Check | Rule |
|---|---|
| `key-dead` | master weight 0, thresholds 1/1/1 |
| `forwarder-code` | the forwarder runs wasm with the published sha256 |
| `plan-bound` | the stored plan passes the rules of section 2 |
| `signers-derived` | the account's signers are exactly the ones the chain leaves at its current sequence number, each with weight 1, and there is at least one |
| `nothing-attached` | no sponsored or sponsoring entries, no selling liabilities, and as many sub-entries as signers plus trustlines |
| `reserve` | balance >= `floor`, and balance >= the reserve of section 2 at the base reserve of that day. A warning if `floor` alone would no longer cover that reserve |
| `trustlines` | every classic token has an authorised trustline, there are no others, and each token's contract says the wallet is authorised to hold it. Warnings: clawback, and a plan that does not list XLM |
| `allowance-live` | every allowance is alive; a warning if it ran out and can be renewed, a failure if no link is left |
| `time-left` | at least one renewal is left; a warning if the last one ends within a year |
| `storage-ttl` | plan entry, forwarder instance, code and token instances live for more than 14 days; otherwise a warning |
| `born-clean` | see below |
| `recovery-exit` | a warning that names the key, if there is an exit |

`born-clean` exists because token allowances survive the deletion of an account. A dishonest creator could open the account, approve a thief, merge it away, and then perform a perfect birth. So the history is read from its oldest transaction:

- The first transaction that creates the account must have exactly the operations of section 4.
- Any earlier transaction in which the address (also under a muxed `M...` name) is a source fails the check, unless it is one of the chain's own. Transactions that merely mention it do not matter.
- The history must reach the start of the network, or go back further than an allowance can live (3,110,400 ledgers, or more if the network allows more by then). Otherwise the result is "unknown", never "pass". The reference reads at most 2,000 transactions, oldest first, and says "unknown" if that was not enough.

Signers after `u = sequence - base` steps, with `k = max(0, floor((u - 1) / 2))`: `hash(armTx(k))` unless `u == 2k + 2`; `hash(signerTx(k + 1))` if it exists; `hash(exitTx)` if it exists.

## 7. Courier

A courier is a one-shot account that carries one payment from a wallet to a classic account. It is born like an address (section 4) with the exact reserve of that day as its balance, `base = (start + 6) << 32`, valid until ledger `start + 6`. Its signers are added in the order of this table.

| Transaction | Sequence | Opens at | Operations |
|---|---|---|---|
| `deliver` | base + 1 | start + 7 | payment with memo; trustline removal; merge into the funder |
| `payOnly` | base + 2 | start + 7 | payment with memo |
| `refund` | base + 3 | start + refundAfter | `arm` as in 3.1, with a one-link plan to the wallet |
| `close` | base + 4 | start + refundAfter + closeAfter | trustline removal; merge into the funder |

- `minSeqNum` is `salt mod base` for the first three. The salt is 53 random bits and keeps the hashes on the account from being guessed before use.
- Defaults: `refundAfter` 720 (an hour), `closeAfter` 2,880 (four hours). `refundAfter` is 8 to 518,400.
- `close` has `minSeqNum = base + 3`, so it is invalid until `refund` was submitted, and carries the salt as a numeric memo. It also becomes valid if `refund` failed, but while money is there the trustline cannot be removed, so nothing is lost by it.
- `close` does not exist for XLM, because a merge would hand money that is still there to the funder.
- `deliver` merges whatever XLM is left into the funder. If an XLM courier holds more than twice its reserve above the ordered amount, submit `payOnly` instead, and the rest goes back with `refund`. A smaller excess goes to the funder.
- The plan of `refund`: `to` = the wallet, `tokens` = the one token, `start` = the ledger `refund` opens at, `every` 0, `links` 1, `life` 3,000,000, `base` as above, `floor` = the exact reserve, (2 + trustlines + signers) × the base reserve on the day it was opened, no exit.
- The refund works from `start + refundAfter` for about 173 days, the longest a renewal can be signed for. After that the money can no longer be moved.
- There is only one `refund`. Before a wallet pays a courier it checks that the history starts with exactly this birth, that the forwarder has no plan on record for the account (it could have one from an earlier life), that a simulated `refund` works, and that the forwarder, its code and the token stay in storage for a week after the refund opens.
- An account can only be merged when its sequence number is below `ledger << 32`. That is why `deliver` opens after ledger `start + 6`.
