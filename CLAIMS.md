# What we claim, and how to check it

- **Mainnet**: we did it once with real money. The [transactions](proof/README.md#on-stellar-mainnet) are there for good.
- **Live**: `npm run prove` does it on Stellar testnet in front of you. The [recorded run](proof/README.md) links the transactions.
- **Private network**: `npm run prove:future` does it on a Stellar network of its own, in Docker, because it needs the network's rules to change.
- **Tested**: covered by the test suite, `npm test` or `cargo test`.
- **Measured**: a script measures it, and you can run the script.

| Claim | Kind | Where |
|---|---|---|
| The whole trip works with real USDC: to an address, to a passkey wallet, and out with a memo | Mainnet, December 27, 2026 | [nine transactions](proof/README.md#on-stellar-mainnet) |
| The key of an address with real dollars on it steals nothing | Mainnet, and you can try it | [the site](https://usemortmain.vercel.app/#steal), or the command in the [README](README.md#take-the-money) |
| The key of a deposit address can do nothing: not pay, not change signers, not approve, not delete | Live | lane `attack` |
| An exchange-style payment reaches a passkey wallet, and that wallet can pay the exchange back with a memo | Live | lane `trip` |
| Delivery works for a wallet that is not deployed yet | Live | lane `receive` |
| Money that arrives after every permission ran out is not lost. A stranger catches up and delivers it | Live | lane `receive` |
| The reserve of the address is never delivered | Live | lane `receive` |
| Nobody can run a renewal early or replay an old one | Live | lane `attack` |
| A bound address cannot be pointed to another wallet | Live | lane `attack` |
| With too little XLM on the address, neither a renewal nor the recovery key is wasted by us, and we say how much is missing | Private network | lane `reserve` |
| Renewals survive a lower network limit on lifetimes, down to the lowest one the network's rules allow | Live for the first step, private network for the last, tested for every step | lanes `limit` and `storage`; `a_renewal_picks_the_longest_lifetime_the_network_allows` |
| Addresses renew without help after the network doubles its account reserve, and no delivery can take what the next renewal needs | Private network | lane `reserve` |
| Contracts that were archived are restored before anything depends on them | Private network | lane `storage` |
| The optional recovery key works only after a long silence, and only for its holder | Live | lane `recover` |
| A dishonest creator can cheat, and the audit catches it | Live, the theft included | lane `reborn` |
| If the exchange cannot take the payment, the money returns to the wallet | Live | lane `refund` |
| Dust sent to a courier cannot block it | Live | lane `dust` |
| All 456 renewals follow from public data | Live | lane `rebuild` |
| [SPEC.md](SPEC.md) is enough to compute every hash without our code | Tested. A second implementation in Python, written from the text alone, matches all three vectors | [`check.py`](packages/sdk/vectors/check.py), [`v1.json`](packages/sdk/vectors/v1.json) |
| Whatever strangers do and in whatever order, money is on the address or in its wallet, and no delivery takes what the next renewal needs | Tested, 256 random sequences in which the network's reserve changes as well | [`invariants.rs`](contracts/forwarder/src/invariants.rs) |
| The code on the network was built from this source | Live, on both networks. GitHub built it as well, got the same hash and signed it (SEP-55), and every CI run has to get it again | lane `code` for testnet; [the audit](https://usemortmain.vercel.app/a/GALCSAUGEK4DIYXJ5DBYNGACRYSC7JFTNWTXGC673JQZW4KHRMP2CJAW) for mainnet; [release](https://github.com/RaYYeR220/mortmain/releases), [`release.yml`](.github/workflows/release.yml), [`ci.yml`](.github/workflows/ci.yml) |
| 47,770 contracts held 131 million USDC on Stellar | Read on December 25, 2026, 23:02 UTC. Changes daily | [Horizon](https://horizon.stellar.org/assets?asset_code=USDC&asset_issuer=GA5ZSEJYB37JRC5AVCIA5MOP4RHTM335X2KGX3IHOJAPP5RE34K4KZVN), `num_contracts` and `contracts_amount` |
| A renewal uses at most 14% of its fixed limits and 4% of its fixed fee | Measured | `npx tsx scripts/check-footprint.ts` |

## What we do not claim

- **That the shared idea is only ours.** [Letterbox](https://github.com/Spagero763/letterbox) published keyless addresses kept alive by pre-authorised approvals ten days before our first commit. New here are the chain that outlives the 20 entries an account can hold, and the way back.
- **That anybody else uses it on mainnet.** There is one address there, and we opened it. The attacks and the odd cases above ran on testnet or a private network, against the same contract code.
- **That it works with a particular exchange.** None was involved. The address accepts ordinary payments, which is what exchanges send. An exchange that can only pay by creating a new account, or that blocks unknown addresses, is outside our control.
- **That it works for 100 years.** The chain is built for that. Nobody can promise what the network will look like. See "Ways to lose a renewal" in [SECURITY.md](SECURITY.md).
- **That an address needs no help whatever happens.** If the network more than doubles its account reserve and nobody sends the address some XLM before its next renewal, a stranger can end its chain. The last claims of lane `reserve` show it.
- **That the 80-day schedule was watched for real.** Missed renewals and catching up are shown on a schedule of 4 ledgers with the same code.
- **That the audit replaces trust in a history server.** It needs one that goes back to the birth of the address. If it cannot see that far it says `unverified`.
- **That the contract was audited** by a third party.
- **That amounts are private.** Every payment and the wallet behind it are public.
