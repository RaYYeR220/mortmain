# What we claim, and how to check it

- **Live**: `npm run prove` does it on Stellar testnet in front of you. The [recorded run](proof/README.md) links the transactions.
- **Tested**: covered by the test suite, `npm test` or `cargo test`.
- **Measured**: a script measures it, and you can run the script.

| Claim | Kind | Where |
|---|---|---|
| The key of a deposit address can do nothing: not pay, not change signers, not approve, not delete | Live | lane `attack` |
| An exchange-style payment reaches a passkey wallet, and that wallet can pay the exchange back with a memo | Live | lane `trip` |
| Delivery works for a wallet that is not deployed yet | Live | lane `receive` |
| Money that arrives after every permission ran out is not lost. A stranger catches up and delivers it | Live | lane `receive` |
| The reserve of the address is never delivered | Live | lane `receive` |
| Nobody can run a renewal early or replay an old one | Live | lane `attack` |
| A bound address cannot be pointed to another wallet | Live | lane `attack` |
| Renewals survive a lower network limit on lifetimes, down to half of today's | Live for the first step, tested for every step | lane `limit`; `a_renewal_picks_the_longest_lifetime_the_network_allows` |
| A dishonest creator can cheat, and the audit catches it | Live, the theft included | lane `reborn` |
| If the exchange cannot take the payment, the money returns to the wallet | Live | lane `refund` |
| Dust sent to a courier cannot block it | Live | lane `dust` |
| All 456 renewals follow from public data | Live | lane `rebuild` |
| Two implementations can agree on every hash | Tested | [`vectors/v1.json`](packages/sdk/vectors/v1.json) |
| Whatever strangers do and in whatever order, money is on the address or in its wallet | Tested, 256 random sequences | [`invariants.rs`](contracts/forwarder/src/invariants.rs) |
| The code on the network was built from this source | Live, plus a build in CI that has to give the same hash | lane `code`; [`ci.yml`](.github/workflows/ci.yml) |
| 47,770 contracts held 131 million USDC on Stellar | Read on December 25, 2026, 23:02 UTC. Changes daily | [Horizon](https://horizon.stellar.org/assets?asset_code=USDC&asset_issuer=GA5ZSEJYB37JRC5AVCIA5MOP4RHTM335X2KGX3IHOJAPP5RE34K4KZVN), `num_contracts` and `contracts_amount` |
| A renewal uses 24 to 52% of its fixed limits and at most 4.4% of its fixed fee | Measured | `npx tsx scripts/check-footprint.ts` |

## What we do not claim

- **That it works with a particular exchange.** None was involved. The address accepts ordinary payments, which is what exchanges send. An exchange that can only pay by creating a new account, or that blocks unknown addresses, is outside our control.
- **That it works for 100 years.** The chain is built for that. Nobody can promise what the network will look like. See "What can go wrong without an attacker" in [SECURITY.md](SECURITY.md).
- **That the 80-day schedule was watched for real.** Missed renewals and catching up are shown on a schedule of 4 ledgers with the same code.
- **That the audit replaces trust in a history server.** It needs one that goes back to the birth of the address. If it cannot see that far it says `unverified`.
- **That the contract was audited** by a third party.
- **That amounts are private.** Every payment and the wallet behind it are public.
