# Recorded proof

A failure code such as `tx_bad_auth` is a pass: that action had to be refused, for exactly that reason. This page is generated from [`recorded.json`](recorded.json) and [`future.json`](future.json).

## On Stellar testnet

One run of `npm run prove -- --save`, 2026-12-25: **63 of 63 claims held** in 94 seconds, 29 of them with a transaction of their own. Run `npm run prove` to get your own.

Forwarder `CBTTS5ZFEEO4PLICYAAV7DZTTTBR5GWE7EKAEAI7MYL6RBMX3RPBFABS`, code `5b3771771abc853f1721924e6a99b27db6d58a1232e08806b39563fe73458400`.

### The code on the network is the code in this repository

| Claim | Result | |
|---|---|---|
| sha256 of the wasm in this repository | `5b3771771abc853f1721924e6a99b27db6d58a1232e08806b39563fe73458400` |  |
| the network runs that code | `1` |  |

### Exchange to passkey wallet and back

| Claim | Result | |
|---|---|---|
| passkey wallet created (OpenZeppelin smart account) | `ok` | [transaction](https://stellar.expert/explorer/testnet/tx/2ef30174332fecbca245635cc41eb1d8c742d8441ac601ce81f0c69c748f3d4c) |
| deposit address opened for it | `ok` | [transaction](https://stellar.expert/explorer/testnet/tx/31882b4c7ca0da3f674a8f70379903659c0289c661c0831dc569859372c6448b) |
| exchange withdraws to the deposit address | `ok` | [transaction](https://stellar.expert/explorer/testnet/tx/2fd46f087577471ad13100b27bb7add69669232143e959d5d9dddcf9cbc33d07) |
| stranger delivers it | `ok` | [transaction](https://stellar.expert/explorer/testnet/tx/1bd01326be9fd59e99bbdf9a55b61ad4d691ce824aa5b25e6c3890dc702b1bf3) |
| passkey wallet holds | `5` |  |
| courier opened, key dead from the start | `ok` | [transaction](https://stellar.expert/explorer/testnet/tx/e2aad6178427667dc85962fb43b94229c058319d9ac4282b4c4410729857ee7b) |
| the wallet checks the courier before paying it | `pass` |  |
| passkey signs, wallet pays the courier | `ok` | [transaction](https://stellar.expert/explorer/testnet/tx/bef1b8b9563d2c5dd441237f761cc1a02c93cb2733db82873de2d81933c6c9ad) |
| courier pays the exchange, with the memo | `ok` | [transaction](https://stellar.expert/explorer/testnet/tx/02a350fcbf721e7be65ee8f93a7a5c6142c9a400b0a870c409ce3ddcadc9f4cc) |
| exchange has its money back | `20` |  |
| courier still exists | `false` |  |

### Money arrives even after every permission ran out

| Claim | Result | |
|---|---|---|
| address opened, key dead from the start | `ok` | [transaction](https://stellar.expert/explorer/testnet/tx/8b71b5306c928e4158cf8c59899fa21adfdefed03661a5ca8b7d08915271ad4b) |
| exchange pays it like any account | `ok` | [transaction](https://stellar.expert/explorer/testnet/tx/9fe4f77659ea7b8998a090a04c47f1fb04579c8df7c127b933ffe013cb0c6bdb) |
| stranger delivers it to a wallet that is not deployed yet | `ok` | [transaction](https://stellar.expert/explorer/testnet/tx/19d5708d954b0b8e47f7247c6f916c44284024ea7da3beab59d01d33ca7b1874) |
| wallet holds | `5` |  |
| stranger still has | `20` |  |
| exchange pays again after the permission ran out | `ok` | [transaction](https://stellar.expert/explorer/testnet/tx/1250550043027f05efee70b81a18a12a3ed564d2f89d6a67934aecccd3bdec9c) |
| money waits on the address | `5` |  |
| stranger catches up on missed renewals | `true` | [transaction](https://stellar.expert/explorer/testnet/tx/d47455848249d5f040ecfe5f6076112301238f5c83badcdea09a9c5918a8a20b) |
| delivered after catching up | `ok` | [transaction](https://stellar.expert/explorer/testnet/tx/2350947884005f2cab8787f82243bf3e82be3ec03cf86bfac41f719705f72d79) |
| delivered after catching up | `ok` | [transaction](https://stellar.expert/explorer/testnet/tx/50dbdf119b01b372def40359cb395c26fa2ce5cc5abcd337c8f25cf736d3d389) |
| wallet holds | `10` |  |
| XLM reserve is untouched | `6` |  |

### The network lowers a limit that old renewals rely on

| Claim | Result | |
|---|---|---|
| address opened with renewals 200 days long, 180 are allowed | `ok` | [transaction](https://stellar.expert/explorer/testnet/tx/9ae5723649cc491bc895633cc266d10189738fbdafc98902ec7c2733382bed22) |
| the first renewal took its next shorter lifetime | `9068857` |  |
| somebody pays it | `ok` | [transaction](https://stellar.expert/explorer/testnet/tx/afd37cb8e40afcec3ffe1e920e6588699bfd788a492106541c329fdf3981e783) |
| delivered | `ok` | [transaction](https://stellar.expert/explorer/testnet/tx/b21206006c41cd5911d6513afc87e894629577db798baf1cbbf626a6993e24e8) |
| wallet holds | `5` |  |
| a renewal that cannot work is caught before it is spent | `contract_error_9` |  |

### Attacks that have to fail

| Claim | Result | |
|---|---|---|
| address opened for 100 years | `ok` | [transaction](https://stellar.expert/explorer/testnet/tx/1ef2fa5647a5ac0b09ea37cf8a637d2630ad83e5ef9a47f66967b4c1cadca378) |
| take the money with the real private key | `tx_bad_auth` |  |
| give the key its power back | `tx_bad_auth` |  |
| approve a thief on the token contract | `tx_bad_auth` |  |
| delete the account | `tx_bad_auth` |  |
| run the next renewal 80 days early | `tx_too_early` |  |
| replay the first renewal | `tx_bad_seq` |  |
| (control) an account can bind itself once | `ok` | [transaction](https://stellar.expert/explorer/testnet/tx/d918b0a7b49c245a165fbc14ea4a93f6bcf2e263d92b822b3c07188baeebae18) |
| point a bound account to another wallet | `plan_mismatch` |  |
| deliver a token the address never accepted | `token_not_listed` |  |
| money is still there | `5` |  |
| audit of this address | `sound` |  |
| audit when one number of the plan is changed | `broken` |  |

### A dishonest creator, and the audit that catches it

| Claim | Result | |
|---|---|---|
| (known attack) a dishonest creator can steal like this | `ok` | [transaction](https://stellar.expert/explorer/testnet/tx/7345bd8032d4df38d0c88706f15f4f7ae8a445f2d5f87c78e56a1fa61295fd07) |
| the audit refuses that address | `broken` |  |
| and names the reason | `born-clean` |  |

### The exchange cannot take the money

| Claim | Result | |
|---|---|---|
| the check before sending warns | `That address does not accept USDC.` |  |
| delivery to an exchange that cannot take it | `payment_no_trust` | [transaction](https://stellar.expert/explorer/testnet/tx/80ffeee4f36d668daab5b466b4af348cca9ccf4c643da962f3c97592b9fb283c) |
| money goes back to the wallet | `ok` | [transaction](https://stellar.expert/explorer/testnet/tx/69a2bde3f7c87919336f0de0d0fde1662d5b553f6d16bbfb789ae7ad0a8d1f96) |
| wallet holds | `5` |  |
| courier deletes itself and frees its reserve | `ok` | [transaction](https://stellar.expert/explorer/testnet/tx/4bccfc19e2bfcad8910ee0aa4628471e9ef9a48ebf02c1db374d19cbdb0a19ee) |

### Somebody tries to block a courier

| Claim | Result | |
|---|---|---|
| a stranger cannot block a delivery with a speck of dust | `ok` | [transaction](https://stellar.expert/explorer/testnet/tx/0b3bb25bdb1a258e29d431025a4ec3bec5464becc3486af533ddff104adaf404) |
| close the courier before the refund ran | `tx_bad_seq` |  |
| refund clears the dust | `ok` | [transaction](https://stellar.expert/explorer/testnet/tx/03830cf49e711523b8222f5d0dbfa9376bdbbb1e2364c2fe6151f03b76c244d6) |
| then the courier can delete itself | `ok` | [transaction](https://stellar.expert/explorer/testnet/tx/cf72326e4187d8db5a93eb432fbf4ed2bd9369fbb5c9b4d54d4a307727b24106) |

### The optional recovery key

| Claim | Result | |
|---|---|---|
| address opened with a recovery key | `ok` | [transaction](https://stellar.expert/explorer/testnet/tx/574cdd3df9e527a1b7753456828cd0c8103f5b7f90effd000c9ef4c2fac46f37) |
| the audit warns about it | `warn` |  |
| use the key while the address is in service | `tx_bad_min_seq_age_or_gap` |  |
| a stranger triggers the recovery | `tx_bad_auth` |  |
| the key takes over after a long silence | `ok` | [transaction](https://stellar.expert/explorer/testnet/tx/11673ff4a5d00e40f14ba4ca74ec6e2886af6039d97469c96b81c542ab606bcd) |
| and can move the money | `ok` | [transaction](https://stellar.expert/explorer/testnet/tx/93f493917764c51e48c631cfd827d3aee90e8d7554098e21cc026d3a26dc3d1b) |

### Anybody can rebuild the chain

| Claim | Result | |
|---|---|---|
| 456 renewals recomputed from on-chain data alone | `a469ee94924baee1de2a7ebb4c5d55813b55dc8042701fd4d1cb2dbc4a9ee881` |  |

## On a private network whose rules change

One run of `npm run prove:future -- --save`, 2026-12-25: **22 of 22 claims held** in 168 seconds. The network runs in Docker and is gone afterwards, so there are no links here. Same contract, same code.

### Everything was archived, and the storage limit is as low as it can get

| Claim | Result | |
|---|---|---|
| forwarder, its code and the token are archived | `3` |  |
| address opened for 100 years, after restoring them | `ok` |  |
| the first renewal took the shortest of its four lifetimes | `750070` |  |
| exchange pays it | `ok` |  |
| delivered | `ok` |  |
| wallet holds | `5` |  |
| storage extended as far as the new limit allows | `ok` |  |

### The network raises the account reserve, twice

| Claim | Result | |
|---|---|---|
| three addresses opened, each with 6 XLM | `true` |  |
| the reserve per entry doubles, the audit still agrees | `pass` |  |
| stranger delivers XLM that arrived | `ok` |  |
| the first address renews without any help | `true` |  |
| the second address renews without any help | `true` |  |
| the third address renews without any help | `true` |  |
| the reserve rises again: the audit raises the alarm | `fail` |  |
| stranger takes out the XLM the next renewal needs | `invoke_host_function_trapped` |  |
| an honest delivery leaves enough behind | `ok` |  |
| so that address renews | `true` |  |
| the second has too little, and the keeper does not waste its renewal | `low_reserve` |  |
| it says how much is missing | `0.5` |  |
| with that, it renews | `true` |  |
| (known limit) a stranger wastes the renewal of the third, which nobody helped | `set_options_low_reserve` |  |
| the audit says so | `broken` |  |
