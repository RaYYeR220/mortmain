# Security

Not audited by a third party. The contract is about 170 lines of code with its types; please read it.

To report a problem, open a private security advisory on this repository.

## Who can do what

| Who | Can | Cannot |
|---|---|---|
| Holder of the address's key | nothing | pay, change signers, approve anybody, merge |
| Any stranger | deliver, renew, extend storage, all at their own cost | choose where money goes, make the address pay a fee, run a link early |
| The creator, after birth | the same as any stranger | the same as any stranger |
| The funder of a courier | get the reserve back, and up to 2.5 XLM if more XLM than ordered was sent | touch the ordered amount, or any other token |
| The forwarder | move money of an armed address to the wallet in its plan | anything else; it has no admin and cannot be upgraded |
| The issuer of a token | freeze or claw back, if the asset allows it | |
| Holder of the recovery key, if one was set up | take over after `gap` ledgers without activity | act before that |

## The two secret keys in this repository

They are here on purpose, and there are no others. One belongs to the mainnet address on the front page (`proof/mainnet.json`), one to its twin on testnet (`proof/demo.json`). Each lost its power in the transaction that created its address, so there is nothing left to leak, and everybody can check it: `mortmain audit` reads the weight of the key from the network.

Do not use either key for anything else. On any other network it is an ordinary key that everybody knows. And money sent to these two addresses goes to our wallets, not to yours.

## Attacks that were tried

Every line is run live by `npm run prove`.

- Spend, change signers, approve a thief or delete the account with the real key: `tx_bad_auth`.
- Run a renewal early: `tx_too_early`. Replay an old one: `tx_bad_seq`.
- Point an address that is already bound to another wallet: `plan_mismatch`.
- Block a courier by sending it a speck of dust: the plain payment goes through instead.
- Close a courier before its refund, which would lock its money in: `tx_bad_seq`.
- Use a recovery key early: `tx_bad_min_seq_age_or_gap`. Trigger the recovery without the key: `tx_bad_auth`.

And on a private network whose rules are changed on the way, by `npm run prove:future`:

- Take out the XLM the next renewal needs after the network raised its reserve: refused.

## A dishonest creator can cheat. The audit catches it.

Token allowances survive the deletion of an account. Somebody who opens an address for you could first open the account normally, approve themselves, delete it, and only then perform a clean birth. The result looks perfect and can be emptied. `npm run prove` performs this theft for real and shows that the audit refuses the address (`born-clean`).

The same trick works across networks. An address can be sound on testnet while its key works as usual on mainnet. Every report names the network it is about, and the site warns next to a testnet verdict.

If somebody else opened your address, audit it before you use it. If you opened it with this SDK, the key never existed outside one function call.

The audit needs a history server that goes back far enough. When it cannot see the whole past it says `unverified`, not `sound`.

## If you run renewals or deliveries for strangers

Plans are written by strangers. The SDK only runs plans whose tokens are built-in Stellar assets, refuses a delivery that asks for the payer's signature, and refuses to pay more than 5 XLM for one.

**Dust can cost you money.** Sending an address a speck of dust costs almost nothing, delivering it costs 0.01 XLM. At one round a minute that would be about 15 XLM a day. So `mortmain keep` leaves amounts below 0.01 of a token alone; `--at-least` changes that. They wait on the address and go along with the next larger payment.

Keep about 10 XLM free on the account that pays. A renewal has to offer that much as its fee, and gets nearly all of it back.

## Ways to lose a renewal

A renewal that fails on the network is used up. Strangers may submit renewals, so they can also submit one at a moment when it has to fail. We looked for such moments:

- **The network raises the reserve of accounts.** An address keeps 6 XLM (with one token), enough until the reserve more than doubles. No delivery can take it below what the next renewal needs. If the reserve ever rises further, somebody has to send the address some XLM before its next renewal opens. The audit reports it, and the keeper says how much. **If nobody does, a stranger can end the chain.** `npm run prove:future` shows both.
- **Something the renewal reads was archived.** The record of the address and its tokens stay in storage for 173 days, and every renewal pushes that date out. The forwarder and its code are shared by all addresses, and renewals do not extend them. Deliveries do, by one day of code at a time, and `mortmain keep` does it fully. If all of that stops for months, the code is archived for every address at once. The SDK restores what is missing before it renews, but a stranger who submits a due renewal at that moment wastes it. The next link works 80 days later.
- **The recovery key is used while the address holds too little XLM.** The network would use the attempt up, and nothing could leave the address again. The SDK checks the reserve first and does not send it.
- **The network limits how long permissions live.** Every renewal is signed for four lifetimes and takes the longest one allowed that day. The shortest is below the lowest limit the network's own rules permit.
- **Renewals cost more.** Fees and limits were fixed at birth, with room to spare: 25 to 45 times today's fee, 17 times the instructions, 7 times the bytes written (`scripts/check-footprint.ts` measures it). Before it submits anything the SDK compares a dry run with these limits.

## What else can go wrong without an attacker

- **Protocol changes.** Renewals are fixed up to 100 years ahead. An upgrade that changes what a renewal touches would end the chain. The optional recovery key exists for this case.
- **A recovery key can be kept waiting.** It works after a silence of `gap` ledgers, and every renewal ends a silence. As long as somebody pays for renewals, the key does not work. That is the point if the address is in service, and a nuisance if it is not.
- **Nobody presses the button.** One missed renewal has no effect. After two in a row deliveries stop, and money that arrives waits on the address until anyone runs the missed links.
- **Ledger speed.** The schedule counts ledgers. If they take one second instead of five, 100 years become 20. A chain can be up to 3,000 links long; choose more of them if that worries you.
- **Payments the address cannot take.** Tokens without a trustline are rejected by the network and stay with the sender. Claimable balances sent to the address cannot be claimed by anyone.
- **Issuers.** The issuer of a token can freeze or claw back what is on the address if the asset allows it, as with any account, and can refuse the wallet. The audit asks each token whether the wallet may hold it, but that can change later. Validators can freeze ledger entries by vote ([CAP-77](https://github.com/stellar/stellar-protocol/blob/master/core/cap-0077.md)), these included.
- **A refund that nobody runs.** The refund of a courier opens after an hour and works for about 173 days. After that the money is stuck. `mortmain send` and the site run it as long as they are open; `mortmain resume` does it later.
- **Old and busy addresses.** Public history servers forget after about a year on mainnet. For an older address with more than 2,000 transactions since then, the audit stops reading and says `unverified`, never `sound`.
- **The reserve** (6 XLM with one token) stays on the address for good.
