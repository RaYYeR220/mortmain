# Mortmain

![A road of 456 discs, one for each renewal, from today to August 2126](apps/web/public/og.png)

**A deposit address for a passkey wallet that no one holds the key to. It is built to run for 100 years, and an exchange can pay it like any other account.**

An exchange can only withdraw to a classic Stellar account, a `G…` address. A passkey wallet is a contract, a `C…` address. So the person with the safest and simplest wallet on Stellar cannot withdraw to it.

On December 25, 2026, 47,770 contracts held 131 million USDC on Stellar ([Horizon](https://horizon.stellar.org/assets?asset_code=USDC&asset_issuer=GA5ZSEJYB37JRC5AVCIA5MOP4RHTM335X2KGX3IHOJAPP5RE34K4KZVN); that counts every contract, not only wallets). An ordinary withdrawal can reach none of them.

Every known way around this has a catch: the address expires, or everybody's money goes through one shared account, or a company keeps a key for each user. Mortmain gives the wallet a `G…` address of its own. It belongs to nobody, it can send money to that one wallet and nowhere else, and any stranger can keep it running.

**What it costs:** 6 XLM that stay on the address for good, and about 1 XLM a year to keep it running. Whoever opens it pays, normally the maker of the wallet. The user pays nothing.

*Mortmain* is an old legal word for property that can never change hands: "dead hand".

<!-- proof -->
**On mainnet, 2 real USDC went all the way round:** to an address, to a passkey wallet and out again with a memo. [Every transaction](proof/README.md#on-stellar-mainnet).

**On testnet, 63 of 63 claims held**, attacks included, in the recorded run (2026-12-27, 95 seconds). [Every claim with its transaction](proof/README.md#on-stellar-testnet). On a private network whose rules change, 27 of 27.
<!-- /proof -->

## Check it in five minutes

Or [watch it in two and a half](https://youtu.be/yarca3faUKo).

1. **Steal the money.** Open [usemortmain.vercel.app](https://usemortmain.vercel.app/#steal). The private key of a mainnet address with real dollars on it is on the page. Your browser signs with it and sends the theft to the network, which answers `tx_bad_auth`.
2. **Take the whole trip.** [Make a wallet with a passkey](https://usemortmain.vercel.app/app), give it an address, let a test exchange pay it, deliver the money, send some back with a memo. On testnet, about two minutes, no sign-up, nothing to pay.
3. **See why it holds.** [The audit](https://usemortmain.vercel.app/a/GARYWCL7GPCYJCRTDT5QU3PXFE3DYVTT64C2HA77FZN7L65WKV7D7EEW) works out all 456 renewals from public data and compares them with the network. Press "Renew too early" to be refused.
4. **Run the proof** below, or read [the last recorded one](proof/README.md).

## Run it

Node 22.12 or newer. No keys, no accounts, no configuration.

```sh
git clone https://github.com/RaYYeR220/mortmain && cd mortmain
npm ci && npm run prove
```

`prove` makes its own accounts on Stellar testnet and checks every claim in this file against the live network, attacks included, in about 100 seconds. It exits with 1 if a single one does not hold.

An address is meant to outlive today's network settings, and testnet does not change those on request. If you have Docker, `npm run prove:future` starts a private Stellar network, raises the account reserve, cuts the storage limit to the lowest legal value, lets contracts be archived, and checks that addresses go on working.

<!-- demo -->
## Take the money

This is the secret key of an address on Stellar mainnet with 2 real USDC on it, [`GALCSA…P2CJAW`](https://stellar.expert/explorer/public/account/GALCSAUGEK4DIYXJ5DBYNGACRYSC7JFTNWTXGC673JQZW4KHRMP2CJAW). It is published on purpose and gives nothing away: [the transaction that created the address](https://stellar.expert/explorer/public/tx/3b8e1440f64f40409c1f96d1cd8c1c56fe9757c1719a83697ea5ac975fe1a461) set the weight of this key to 0. Send the money to yourself with the official [Stellar CLI](https://developers.stellar.org/docs/tools/cli):

```sh
stellar tx new payment --amount 20000000 \
  --asset USDC:GA5ZSEJYB37JRC5AVCIA5MOP4RHTM335X2KGX3IHOJAPP5RE34K4KZVN \
  --source-account SDUE4U5AQZHQWIUMDXL7IZZSCO3S7WGZ5LK2HLWBQLQNZZ4ER7NBJPXL \
  --destination GALCSAUGEK4DIYXJ5DBYNGACRYSC7JFTNWTXGC673JQZW4KHRMP2CJAW \
  --rpc-url https://mainnet.sorobanrpc.com \
  --network-passphrase "Public Global Stellar Network ; September 2015"
```

```
error: transaction submission failed: TxBadAuth
```

Put your own address after `--destination`; the answer is the same. Then see why, in the folder from above:

```sh
npx mortmain audit GALCSAUGEK4DIYXJ5DBYNGACRYSC7JFTNWTXGC673JQZW4KHRMP2CJAW --network mainnet
```
<!-- /demo -->

## Who it is for

- **Wallet teams** whose users have passkeys instead of seed phrases. One call gives a user an address to paste into an exchange's withdrawal page.
- **Their users**, who get to skip the "first create a second wallet" step.
- **Exchanges and ramps** have nothing to do. The address is an ordinary account to them.

It also works the other way. An exchange tells people apart by a memo, and a contract wallet cannot attach one. `mortmain send` pays the exchange through a one-time account that carries the memo, then deletes itself. If the exchange cannot take the payment, the money goes back to the wallet.

## Use it

<!-- example -->
```ts
// Opens a deposit address for a wallet, lets somebody pay it, and delivers the money.
//   npx tsx examples/deposit-address.ts
import { randomBytes } from 'node:crypto';
import { Asset, Operation, StrKey } from '@stellar/stellar-sdk';
import { Client, TESTNET, audit, openAddress, sweepAll } from 'mortmain-sdk';

const client = new Client(TESTNET);
const payer = await client.throwawayAccount();
// Your user's smart wallet. It may not be deployed yet; any C-address works.
const wallet = StrKey.encodeContract(randomBytes(32));

const { ok, address, chain } = await openAddress(client, { to: wallet, assets: [Asset.native()], funder: payer });
// Until this is true the address cannot deliver. renew(client, chain, payer) tries again.
if (!ok) throw new Error('Do not use this address yet.');
console.log(`give this to the exchange  ${address}`);
console.log(`audit                      ${(await audit(client, address)).verdict}`);

// The exchange pays it like any other account.
await client.send(payer, [Operation.payment({ destination: address, asset: Asset.native(), amount: '25' })]);
// Then anyone at all can push the money to the wallet.
await sweepAll(client, chain, payer);
console.log(`the wallet received        ${Number(await client.balance(wallet, Asset.native())) / 1e7} XLM`);
```
<!-- /example -->

The same from a terminal. `npm link -w packages/cli` puts `mortmain` on your PATH, and also makes it a plugin of the official CLI: `stellar mortmain audit G…`.

```sh
mortmain new --to C…                        # open an address for this wallet
mortmain audit G…                           # check every guarantee against the network
mortmain keep G…                            # renew and deliver, again and again
mortmain send --from C… --to G… --amount 5 --memo 123456
```

## How it works

```mermaid
flowchart LR
  X[Exchange] -- ordinary payment --> G["Deposit address G…<br/>key weight 0"]
  G -- allowance --> F[Forwarder contract<br/>no admin, no upgrades]
  A((Anyone)) -. deliver .-> F
  F -- only destination --> C["Passkey wallet C…"]
  A -. renew every 80 days .-> G
```

1. **Born without an owner.** One transaction creates the account, adds its trustlines and sets the weight of its own key to 0. From then on the network refuses everything signed with that key.
2. **It still can do one thing.** An account may name a transaction in advance by its hash and accept it later without a signature. The birth transaction names exactly two: the first renewal and the link after it.
3. **A renewal** gives the forwarder contract an allowance over the address. Stellar allowances end after 180 days at most, so each link also names the next one. 456 links, one every 80 days, make 100 years.
4. **Nobody has to store anything.** All 456 links follow from public data on the ledger. Anyone can recompute them, submit the one that is due, and check that nothing else was ever allowed.
5. **The forwarder** knows one wallet for each address and can never be told another. Nobody can upgrade it.

GitHub [built the contract from this source](https://github.com/RaYYeR220/mortmain/releases) and signed the result (SEP-55). It is the code on mainnet and on testnet, byte for byte. To check the signature:

```sh
gh attestation verify artifacts/mortmain_forwarder.wasm \
  --repo RaYYeR220/mortmain --signer-repo stellar-expert/soroban-build-workflow
```

In the Stellar Registry on mainnet the contract is called [`unverified/mortmain`](https://stellar.rgstry.xyz/contracts/unverified/mortmain), and its code [`unverified/mortmain-forwarder`](https://stellar.rgstry.xyz/wasms/unverified/mortmain-forwarder). "Unverified" is the part of the registry that is open to everybody. The name is for people. We own it and could point it elsewhere, so the SDK never looks it up: it has the contract and its hash written in.

**Who presses the buttons?** Normally the maker of the wallet, who runs `mortmain keep G…`. It renews, delivers, and says when something needs attention. But it takes no permission and no trust: if that company is gone tomorrow, the user, a friend or a stranger can run the same command and has the same power, which is none over where the money goes. A delivery usually costs whoever makes it 0.01 XLM, a renewal 0.2 XLM.

The exact construction, enough to write a second implementation from, is in [SPEC.md](SPEC.md).

## Why not something simpler

| | Works on today's network | No expiry | No pooled funds | No key held for the user |
|---|---|---|---|---|
| Burner address with an allowance | yes | **no**, 180 days | yes | yes |
| Every renewal listed on the account at birth ([Letterbox](https://github.com/Spagero763/letterbox)) | yes | **no**, about 839 days | yes | yes |
| Shared account with memos | yes | yes | **no** | **no** |
| One account per user, run by a service | yes | yes | yes | **no** |
| Contract signers for classic accounts ([CAP-72](https://github.com/stellar/stellar-protocol/blob/master/core/cap-0072.md)) | **no**, needs a protocol change | yes | yes | yes |
| Mortmain | yes | 100 years | yes | yes |

**Letterbox got to the shared idea first.** It is another project of this hackathon, published on 15 December: approvals fixed in advance, submitted by anyone, on an address with no key. We found it on 27 December, when Mortmain was already built. The difference is the chain. Letterbox puts all renewals on the account at birth, an account has room for 20, and then the address ends. In Mortmain each renewal names the next one, so the account never holds more than two and the chain can be as long as we like. Mortmain also stores no renewals, and it covers the way back to the exchange.

The last-but-one row is what Stellar's own developers are discussing in [#1763](https://github.com/orgs/stellar/discussions/1763). The goal there: "The wallet gets a permanent deposit address with no key to hold, no expiry, and no exchange change." Mortmain reaches it on Protocol 30 as it is, except that 100 years is not forever.

Their overview of the options names the main concern about such addresses: ["Trust in whoever sets them up; they can't be changed or closed later"](https://github.com/oceans404/smart-wallet-interop/blob/main/solutions/receive/README.md). Both halves are true here as well.

- **Trust.** A dishonest creator can hide a permission from before the birth, and `npm run prove` carries out that theft for real. `audit` reads the address's whole history and refuses it, so nobody has to trust the creator.
- **No way back.** Nobody can change or close an address, because nobody has power over it. The 6 XLM are gone for good. A wallet that wants a way back can name a recovery key at birth. It works only after a long silence, and every audit shows it.

## What is real and what is not

- **On mainnet there is one address, opened by us.** It made the whole trip once, with 2 real USDC. Nobody else has used it with real money yet.
- **Everything else runs on testnet**, the site's trip and the attacks of `npm run prove` included, because it takes many accounts and money should be free there. It is the same contract, byte for byte, and nothing is mocked.
- The testnet dollars are Circle's testnet USDC, bought on the testnet exchange. If none are for sale that day, the proof says so and makes its own token.
- The wallet in the round trip is an [OpenZeppelin smart account](https://github.com/OpenZeppelin/stellar-contracts), signed for by a passkey. In the proof the passkey is made in software.
- **The "exchange" is an ordinary account of ours**, on both networks. No real exchange took part.
- Missed renewals are shown on a schedule of 4 ledgers instead of 80 days. The rules are the same; only the numbers in the plan differ. The four thefts and the early renewal run against the real 100-year schedule.

Every statement with its evidence, and the list of what we do not claim: [CLAIMS.md](CLAIMS.md).

## Limits

- **The chain is fixed at birth.** A future protocol change could make its later links too expensive or invalid. The margins are wide (at least 7 times the resources and 25 times the fee), and lower limits and a larger reserve are planned for, but this is a margin, not a guarantee. The recovery key exists for this case. It is off by default.
- **Somebody has to press the button.** Missing one renewal changes nothing. After two in a row deliveries pause, and the money waits until anyone catches up.
- **The reserve stays for good:** 6 XLM for an address that takes USDC. Today's network asks for 2.5. The rest is there because an address with too little cannot renew: it is enough until the network more than doubles what it asks for. After that somebody has to add some.
- **Opening one takes 16 XLM in hand.** The first renewal has to offer about 10 XLM as its fee. Nearly all of it comes back in the same transaction.
- **Only tokens chosen at birth** can be received, up to five. XLM is always one of them.
- **Not audited by a third party.** What we attacked and what can go wrong is in [SECURITY.md](SECURITY.md).

Two things we got wrong first. The first version kept the whole contract in storage from inside every renewal; that cost about 12 XLM each time and failed on the live network, because it was more than the limits fixed at birth. And a later version could be killed by the network itself: had the account reserve gone up, a stranger could have delivered the XLM that the next renewal needed, and locked up everything that arrived afterwards. Now the forwarder refuses that delivery, and `prove:future` tries it.

Mainnet then taught us two things that testnet never shows. One public server address can be many machines, and some are a ledger behind: right after a payment they answer as if it had not happened. And the wallet library we use always offers the lowest fee, so on a busy day its transactions are never picked up. The SDK now asks again when an answer is older than its own last transaction ([`patient.ts`](packages/sdk/src/patient.ts)), and it can send for such a library at a fee that gets through ([`relayer.ts`](packages/sdk/src/relayer.ts)).

## What is in here

| | |
|---|---|
| [`contracts/forwarder`](contracts/forwarder/src/lib.rs) | The contract, about 170 lines of code with its types |
| [`packages/sdk`](packages/sdk/src) | Open, audit, renew, deliver, send |
| [`packages/cli`](packages/cli/src) | `mortmain`, also a Stellar CLI plugin |
| [`apps/web`](apps/web/src) | The site: the whole trip in a browser, and an audit page for any address |
| [`prove`](prove/lanes.ts) | The live proof, and [the one with changed rules](prove/future.ts) |
| [`SPEC.md`](SPEC.md), [`vectors`](packages/sdk/vectors/v1.json) | The construction, with test vectors and [a second implementation](packages/sdk/vectors/check.py) |

Tests, builds and the rules of the code are in [AGENTS.md](AGENTS.md). Everything here was written for Stellar Hacks: Full Orbit, starting on 25 December 2026.

MIT licensed.
