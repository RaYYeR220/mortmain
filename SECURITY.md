# Security

Not audited by a third party. The contract is about 80 lines without tests; please read it.

To report a problem, open a private security advisory on this repository.

## Who can do what

| Who | Can | Cannot |
|---|---|---|
| Holder of the address's key | nothing | pay, change signers, approve anybody, merge |
| Any stranger | deliver, renew, extend storage, all at their own cost | choose where money goes, make the address pay a fee, run a link early |
| The creator, after birth | the same as any stranger | the same as any stranger |
| The funder of a courier | get the reserve back | touch the money, except XLM sent above the ordered amount if the plain client flow is bypassed |
| The forwarder | move money of an armed address to the wallet in its plan | anything else; it has no admin and cannot be upgraded |
| The issuer of a token | freeze or claw back, if the asset allows it | |
| Holder of the recovery key, if one was set up | take over after `gap` ledgers without activity | act before that |

## Attacks that were tried

Every line is run live by `npm run prove`.

- Spend, change signers, approve a thief or delete the account with the real key: `tx_bad_auth`.
- Run a renewal early: `tx_too_early`. Replay an old one: `tx_bad_seq`.
- Point an address that is already bound to another wallet: `plan_mismatch`.
- Block a courier by sending it a speck of dust: the plain payment goes through instead.
- Close a courier before its refund, which would lock its money in: `tx_bad_seq`.

## A dishonest creator can cheat. The audit catches it.

Token allowances survive the deletion of an account. Somebody who opens an address for you could first open the account normally, approve themselves, delete it, and only then perform a clean birth. The result looks perfect and can be emptied. `npm run prove` performs this theft for real and shows that the audit refuses the address (`born-clean`).

If somebody else opened your address, audit it before you use it. If you opened it with this SDK, the key never existed outside one function call.

The audit needs a history server that goes back far enough. When it cannot see the whole past it says `unverified`, not `sound`.

## If you run renewals or deliveries for strangers

Plans are written by strangers. The SDK only runs plans whose tokens are built-in Stellar assets, refuses a delivery that asks for the payer's signature, and refuses to pay more than 1 XLM for one.

## What can go wrong without an attacker

- **Protocol changes.** Renewals are fixed up to 100 years ahead. A protocol upgrade that raises a renewal's cost above its fixed limits, or changes what it touches, would end the chain. Limits are 1.9 to 4 times today's use, and the fee is 23 to 100 times today's (measured by `scripts/check-footprint.ts`). That is a margin, not a guarantee. The optional recovery key exists for this case.
- **Settings that may change.** Every renewal is signed for three lifetimes and takes the longest one the network allows on that day, so a lower limit on storage lifetimes does not stop it, down to half of today's plan (87 days). If the network asks accounts for a larger reserve, a delivery can leave more XLM behind than the plan says, never less.
- **Nobody presses the button.** One missed renewal has no effect. After two in a row deliveries stop, and money that arrives waits on the address until anyone runs the missed links.
- **A renewal run while the contract is archived** fails and is used up. The next link works 80 days later. The SDK restores storage first, then rehearses the renewal, and submits nothing that would fail.
- **Ledger speed.** The schedule counts ledgers. If ledgers get faster, 100 years become fewer.
- **Payments the address cannot take.** Tokens without a trustline are rejected by the network and stay with the sender. Claimable balances sent to the address cannot be claimed by anyone.
- **The reserve** (4 XLM with one token) stays on the address for good.
