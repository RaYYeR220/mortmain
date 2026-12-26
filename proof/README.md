# Recorded proof

A failure code such as `tx_bad_auth` is a pass: that action had to be refused, for exactly that reason. This page is generated from [`recorded.json`](recorded.json) and [`future.json`](future.json).

## On Stellar testnet

One run of `npm run prove -- --save`, 2026-12-26: **63 of 63 claims held** in 95 seconds, 29 of them with a transaction of their own. Run `npm run prove` to get your own.

Forwarder `CBTTS5ZFEEO4PLICYAAV7DZTTTBR5GWE7EKAEAI7MYL6RBMX3RPBFABS`, code `5b3771771abc853f1721924e6a99b27db6d58a1232e08806b39563fe73458400`.

### The code on the network is the code in this repository

| Claim | Result | |
|---|---|---|
| sha256 of the wasm in this repository | `5b3771771abc853f1721924e6a99b27db6d58a1232e08806b39563fe73458400` |  |
| the forwarder on the network runs that code | `5b3771771abc853f1721924e6a99b27db6d58a1232e08806b39563fe73458400` |  |

### Exchange to passkey wallet and back

| Claim | Result | |
|---|---|---|
| passkey wallet created (OpenZeppelin smart account) | `ok` | [transaction](https://stellar.expert/explorer/testnet/tx/711bfc8044e03ba3ed2e82a9018fbd38589bde1a1804f667cbc0fd5b5f61db84) |
| deposit address opened for it | `ok` | [transaction](https://stellar.expert/explorer/testnet/tx/d3445db6160b69a4d3f9423e9c192ccf5f03bef6755f8cb3221b4e86fd501d4a) |
| exchange withdraws to the deposit address | `ok` | [transaction](https://stellar.expert/explorer/testnet/tx/cffab0398fd40e6f44afa19122a74c0283b75177ef84386e6d6f722dd49014d7) |
| stranger delivers it | `ok` | [transaction](https://stellar.expert/explorer/testnet/tx/77e78074ba45bed4d97531fb585c2f90e4f676153bc9afbf11e3818adfe010d2) |
| passkey wallet holds | `5` |  |
| courier opened, key dead from the start | `ok` | [transaction](https://stellar.expert/explorer/testnet/tx/646ce8b340ae432491ec9c8c3ce88be66c109b48bda23687116d58ac7b6f4304) |
| the wallet checks the courier before paying it | `pass` |  |
| passkey signs, wallet pays the courier | `ok` | [transaction](https://stellar.expert/explorer/testnet/tx/47839e35323426f08b6cf2f529abefc9aed519700d7455b613e7fc51c7ed1e2d) |
| courier pays the exchange, with the memo | `ok` | [transaction](https://stellar.expert/explorer/testnet/tx/8c7cd865b6b7029a7b13cf7ac1c87326adbb0eafb621cb6b01c77d192dd8bc1a) |
| exchange has its money back | `20` |  |
| courier still exists | `false` |  |

### Money arrives even after every permission ran out

| Claim | Result | |
|---|---|---|
| address opened, key dead from the start | `ok` | [transaction](https://stellar.expert/explorer/testnet/tx/90a72d395ef40c58d94c1942519642873baef58f5ac2a23cc7d4c7bae64694fe) |
| exchange pays it like any account | `ok` | [transaction](https://stellar.expert/explorer/testnet/tx/4ebeccf88c795af2ef86dcb61710b134bd85314b8d21c7f1da3bf21a588624bd) |
| stranger delivers it to a wallet that is not deployed yet | `ok` | [transaction](https://stellar.expert/explorer/testnet/tx/8d1059982d198e0f15af9eae77a11662367f747fca498c4183c1525bd195e98d) |
| wallet holds | `5` |  |
| stranger still has | `20` |  |
| exchange pays again after the permission ran out | `ok` | [transaction](https://stellar.expert/explorer/testnet/tx/682aa156c03376813b8d45f19dac53960441416919baba9fc4b4cafcd2a9b48b) |
| money waits on the address | `5` |  |
| stranger catches up on missed renewals | `true` | [transaction](https://stellar.expert/explorer/testnet/tx/555901ac09a5763d3efa4d460c8e6bed0a116566c13de059c6d32057ff638a72) |
| delivered after catching up | `ok` | [transaction](https://stellar.expert/explorer/testnet/tx/b48860913d528a035e135a313affe4aa8ca25dacb69336254ef6ba10940a9344) |
| delivered after catching up | `ok` | [transaction](https://stellar.expert/explorer/testnet/tx/72c1d7a426334226dea8c3e46e6fafbc7f3e7b4f844ea6ff622f25fdd6323bc8) |
| wallet holds | `10` |  |
| XLM reserve is untouched | `6` |  |

### Renewals that live longer than the network allows

| Claim | Result | |
|---|---|---|
| address opened with renewals 200 days long, 180 are allowed | `ok` | [transaction](https://stellar.expert/explorer/testnet/tx/e2e7b2d793bb6649397b5a73efae231bfe25465f114efe1db8983ef393805534) |
| the first renewal took its next shorter lifetime | `9069548` |  |
| somebody pays it | `ok` | [transaction](https://stellar.expert/explorer/testnet/tx/c7fac763e7ebea05b883492b38d6c6f8d1999aa21957b2c3765f2c59242a5fee) |
| delivered | `ok` | [transaction](https://stellar.expert/explorer/testnet/tx/9ae3135301b3572a273f1ac72eade4424a2a0bebf08f2c13eb361ee76e7b8f1d) |
| wallet holds | `5` |  |
| a renewal that cannot work is caught before it is spent | `allowance_error` |  |

### Attacks that have to fail

| Claim | Result | |
|---|---|---|
| address opened for 100 years | `ok` | [transaction](https://stellar.expert/explorer/testnet/tx/cead22611b41adb20e571d7fc2089f27fb39b7cdc1f8cc64632405f383e9be04) |
| take the money with the real private key | `tx_bad_auth` |  |
| give the key its power back | `tx_bad_auth` |  |
| approve a thief on the token contract | `tx_bad_auth` |  |
| delete the account | `tx_bad_auth` |  |
| run the next renewal 80 days early | `tx_too_early` |  |
| replay the first renewal | `tx_bad_seq` |  |
| (control) an account can bind itself once | `ok` | [transaction](https://stellar.expert/explorer/testnet/tx/68b983ce7f04ed957b48c32f2a81a4a61839dc3e6632ea2970b2c61f9db65c1f) |
| point a bound account to another wallet | `plan_mismatch` |  |
| deliver a token the address never accepted | `token_not_listed` |  |
| money is still there | `5` |  |
| audit of this address | `sound` |  |
| audit when one number of the plan is changed | `broken` |  |

### A dishonest creator, and the audit that catches it

| Claim | Result | |
|---|---|---|
| (known attack) a dishonest creator can steal like this | `ok` | [transaction](https://stellar.expert/explorer/testnet/tx/96321e3ac8dc35b0d5ded682a52cb72a3c493a1a2614662c52680fa408eea3ed) |
| the audit refuses that address | `broken` |  |
| and names the reason | `born-clean` |  |

### The exchange cannot take the money

| Claim | Result | |
|---|---|---|
| the check before sending warns | `That address does not accept USDC.` |  |
| delivery to an exchange that cannot take it | `payment_no_trust` | [transaction](https://stellar.expert/explorer/testnet/tx/6ec0a4e81dabf016d94a012c1cfba10c2172ea0ff04bea152310feae12fca5f2) |
| money goes back to the wallet | `ok` | [transaction](https://stellar.expert/explorer/testnet/tx/842c9856e4aa069f4cd6184c509464f47870ea5846307d9ca97efb5c405652a0) |
| wallet holds | `5` |  |
| courier deletes itself and frees its reserve | `ok` | [transaction](https://stellar.expert/explorer/testnet/tx/adf7dde76fcb90dc8de9a15b878cd1d646cce739e12fb54655d009d800c38551) |

### Somebody tries to block a courier

| Claim | Result | |
|---|---|---|
| a stranger cannot block a delivery with a speck of dust | `ok` | [transaction](https://stellar.expert/explorer/testnet/tx/e3c3bfc1511aaa04baf5c4383888ad7525ea0e0092252ccb3c3f2e842a938c4a) |
| close the courier before the refund ran | `tx_bad_seq` |  |
| refund clears the dust | `ok` | [transaction](https://stellar.expert/explorer/testnet/tx/47e038a7175aff48ae6ec03358ffae8250c88322520b23fb73724002530ba7fa) |
| then the courier can delete itself | `ok` | [transaction](https://stellar.expert/explorer/testnet/tx/c7fa8fa5a25c56112007e22eb556ea9d4ed63875a63d2613e8ed261e0d6738df) |

### The optional recovery key

| Claim | Result | |
|---|---|---|
| address opened with a recovery key | `ok` | [transaction](https://stellar.expert/explorer/testnet/tx/f1db4784d4bbea35a0203c0ad3fe3d60344c359557d492761aab08d9c0a75c77) |
| the audit warns about it | `warn` |  |
| use the key while the address is in service | `tx_bad_min_seq_age_or_gap` |  |
| a stranger triggers the recovery | `tx_bad_auth` |  |
| the key takes over after a long silence | `ok` | [transaction](https://stellar.expert/explorer/testnet/tx/80a4117e6cee810547d7c7ce3254ce04591df38758326bb876fa61a7c398f63b) |
| and can move the money | `ok` | [transaction](https://stellar.expert/explorer/testnet/tx/0202d26e497de3598c14d5386285ab3ce230d8a9302495de23d6eb099f0eb991) |

### Anybody can rebuild the chain

| Claim | Result | |
|---|---|---|
| 456 renewals recomputed from on-chain data alone | `c5a66c11566148128e3d509eadd07107dfe7be83f3e8b913a0c4f93015a8f4f3` |  |

## On a private network whose rules change

One run of `npm run prove:future -- --save`, 2026-12-26: **27 of 27 claims held** in 180 seconds. The network runs in Docker and is gone afterwards, so there are no links here. Same contract, same code.

### Everything was archived, and the storage limit is as low as it can get

| Claim | Result | |
|---|---|---|
| forwarder, its code and the token are archived | `3` |  |
| address opened for 100 years, after restoring them | `ok` |  |
| the first renewal took the shortest of its four lifetimes | `750069` |  |
| exchange pays it | `ok` |  |
| delivered | `ok` |  |
| wallet holds | `5` |  |
| storage extended as far as the new limit allows | `ok` |  |

### The network raises the account reserve, twice

| Claim | Result | |
|---|---|---|
| four addresses opened, each with 6 XLM | `true` |  |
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
| and the audit goes back to a note | `warn` |  |
| (known limit) a stranger wastes the renewal of the third, which nobody helped | `set_options_low_reserve` |  |
| the audit says so | `broken` |  |
| a recovery key with too little XLM would lock the address, so it is not used | `low_reserve` |  |
| with the missing XLM it takes over | `ok` |  |
| a courier opened before all this still returns its XLM, all but the larger reserve | `ok` |  |
| new addresses plan with the new reserve | `15.6` |  |
