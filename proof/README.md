# Recorded proof

One run of `npm run prove -- --save` on Stellar testnet, 2026-12-25: **57 of 57 claims held** in 95 seconds, 26 of them with a transaction of their own. This page is generated from [`recorded.json`](recorded.json). Run `npm run prove` to get your own.

Forwarder `CCKBHBWQPMIVYGESWISXG52LSXKVNG4MJVJX35ZPMBTC55WC726NRJ4U`, code `04e598fa1096a27f7fb55d84570c91bbda1f9926fb630a030c966f7e4d0b4d79`.

A failure code such as `tx_bad_auth` is a pass: that action had to be refused, for exactly that reason.

## The code on the network is the code in this repository

| Claim | Result | |
|---|---|---|
| sha256 of the wasm in this repository | `04e598fa1096a27f7fb55d84570c91bbda1f9926fb630a030c966f7e4d0b4d79` |  |
| the network runs that code | `1` |  |

## Exchange to passkey wallet and back

| Claim | Result | |
|---|---|---|
| passkey wallet created (OpenZeppelin smart account) | `ok` | [transaction](https://stellar.expert/explorer/testnet/tx/0a3052809ebbf1c46c73837b01899d17699438311c14a5efd750a15e96814adc) |
| deposit address opened for it | `ok` | [transaction](https://stellar.expert/explorer/testnet/tx/a72f506c0a4d82c17672a1883a5e5a44f70edbde53ccd68a67bf00fc9a471ad1) |
| exchange withdraws to the deposit address | `ok` | [transaction](https://stellar.expert/explorer/testnet/tx/4caf9a92ca75bdb718b3582375975d896fa3d1601005e2a15f1fd80d1a4bd649) |
| stranger delivers it | `ok` | [transaction](https://stellar.expert/explorer/testnet/tx/dd23880c35af5f66a7e6c43b07d5586f9fa5fc347e375c4f4e88ed6d69d39cff) |
| passkey wallet holds | `5` |  |
| courier opened, key dead from the start | `ok` | [transaction](https://stellar.expert/explorer/testnet/tx/80c44906644293629ac7fe53994ef1c2535fa0c7b9854f6fd6320baab59e404e) |
| the wallet checks the courier before paying it | `pass` |  |
| passkey signs, wallet pays the courier | `ok` | [transaction](https://stellar.expert/explorer/testnet/tx/b262c6e32c7fd48e8c73b176cf909284c250b9974c46173c5b09dea3aa107f4b) |
| courier pays the exchange, with the memo | `ok` | [transaction](https://stellar.expert/explorer/testnet/tx/1e7cec1e303a62c7670e0b7349cc6e95b9f692fb170ef5f42913ad23828d639f) |
| exchange has its money back | `20` |  |
| courier still exists | `false` |  |

## Money arrives even after every permission ran out

| Claim | Result | |
|---|---|---|
| address opened, key dead from the start | `ok` | [transaction](https://stellar.expert/explorer/testnet/tx/caad13a9d71bc49368a4d7f9b38da662b47cbbd938aa302fe585195612ade22d) |
| exchange pays it like any account | `ok` | [transaction](https://stellar.expert/explorer/testnet/tx/c9196628a6fb5e2065d0bdaf0e45d5d3c5f9ab883feb38eae7b7e46b7b9ce5be) |
| stranger delivers it to a wallet that is not deployed yet | `ok` | [transaction](https://stellar.expert/explorer/testnet/tx/c2dd499ac51a2a444b9c6c6486a69532cf0c046f42caeb7fdb477c470361eb73) |
| wallet holds | `5` |  |
| stranger still has | `20` |  |
| exchange pays again after the permission ran out | `ok` | [transaction](https://stellar.expert/explorer/testnet/tx/c80065186e4fd880bf1854e8351cc78d0403a3bf13f82024621f859cd4afe56e) |
| money waits on the address | `5` |  |
| stranger catches up on missed renewals | `true` | [transaction](https://stellar.expert/explorer/testnet/tx/c9ee7acf0c0260585db2130f7ef9b2961ecf93430a7ad9deff879a3cda2752aa) |
| delivered after catching up | `ok` | [transaction](https://stellar.expert/explorer/testnet/tx/f5b6d921a1fea9eaad881cc496a16ca24b18a1d99193a311e2cba02c5ef1a892) |
| delivered after catching up | `ok` | [transaction](https://stellar.expert/explorer/testnet/tx/0bcee8bb5e633b4a74264931701f90621749718e5cb87cdbaa2e575f470c0df0) |
| wallet holds | `10` |  |
| XLM reserve is untouched | `4` |  |

## The network lowers a limit that old renewals rely on

| Claim | Result | |
|---|---|---|
| address opened with renewals 200 days long, 180 are allowed | `ok` | [transaction](https://stellar.expert/explorer/testnet/tx/53804b15511f824a09dfeaec99c4603e2b4fac203e842034f6f03dea5dbd3523) |
| the first renewal took its next shorter lifetime | `9067941` |  |
| somebody pays it | `ok` | [transaction](https://stellar.expert/explorer/testnet/tx/04c516087aad5b725cfb39cccaefe5dbaca0d2e14fa285299c73a19f09b5d1eb) |
| delivered | `ok` | [transaction](https://stellar.expert/explorer/testnet/tx/aeb9e4c210cfbcce3fc745c1d2e5f39b234eefa6cf47df291c7892371558eceb) |
| wallet holds | `5` |  |
| a renewal that cannot work is caught before it is spent | `contract_error_9` |  |

## Attacks that have to fail

| Claim | Result | |
|---|---|---|
| address opened for 100 years | `ok` | [transaction](https://stellar.expert/explorer/testnet/tx/bc099e38e4e888304d967bdce8a8c3f75ec48959a6383438b18a7f974b1357f6) |
| take the money with the real private key | `tx_bad_auth` |  |
| give the key its power back | `tx_bad_auth` |  |
| approve a thief on the token contract | `tx_bad_auth` |  |
| delete the account | `tx_bad_auth` |  |
| run the next renewal 80 days early | `tx_too_early` |  |
| replay the first renewal | `tx_bad_seq` |  |
| (control) an account can bind itself once | `ok` | [transaction](https://stellar.expert/explorer/testnet/tx/9374c033b0e62b47e2c01aa7dc662222c136cfb3da628e4234b42ad1915ee330) |
| point a bound account to another wallet | `plan_mismatch` |  |
| deliver a token the address never accepted | `token_not_listed` |  |
| money is still there | `5` |  |
| audit of this address | `sound` |  |
| audit when one number of the plan is changed | `broken` |  |

## A dishonest creator, and the audit that catches it

| Claim | Result | |
|---|---|---|
| (known attack) a dishonest creator can steal like this | `ok` | [transaction](https://stellar.expert/explorer/testnet/tx/4e91b21b219b387dbe0cd145c7661ac3aa9f4a6b0ac3456dfa6158489390e786) |
| the audit refuses that address | `broken` |  |
| and names the reason | `born-clean` |  |

## The exchange cannot take the money

| Claim | Result | |
|---|---|---|
| the check before sending warns | `That address does not accept USDC.` |  |
| delivery to an exchange that cannot take it | `payment_no_trust` | [transaction](https://stellar.expert/explorer/testnet/tx/e7f3b00e0080cc41f09f8fb6388d91d4ca9a8c141d31915d8d85a6945d0ae820) |
| money goes back to the wallet | `ok` | [transaction](https://stellar.expert/explorer/testnet/tx/751973771925f528e49f40a94318586531f1e2b27ebe9752e75e9b5c1767ab87) |
| wallet holds | `5` |  |
| courier deletes itself and frees its reserve | `ok` | [transaction](https://stellar.expert/explorer/testnet/tx/053e5e2782c946beff912a122c57eef1a41f9236cc9a557760f5dcfbf03b543d) |

## Somebody tries to block a courier

| Claim | Result | |
|---|---|---|
| a stranger cannot block a delivery with a speck of dust | `ok` | [transaction](https://stellar.expert/explorer/testnet/tx/3fadc95ad4b60aeb4be07bce4284c37008d62909c8504a0b63de3e7f4c4fb549) |
| close the courier before the refund ran | `tx_bad_seq` |  |
| refund clears the dust | `ok` | [transaction](https://stellar.expert/explorer/testnet/tx/ee43792aa6a5b13e8b66ec8b2fb316d9b14b0e70f2d0e85d20a3cd4f9e4f5509) |
| then the courier can delete itself | `ok` | [transaction](https://stellar.expert/explorer/testnet/tx/58977f31faf2ebc01562d21d95533e0ccbcc42a04c5ea9576a341c8a6fbb15a1) |

## Anybody can rebuild the chain

| Claim | Result | |
|---|---|---|
| 456 renewals recomputed from on-chain data alone | `7002386801ab49a5706f362a4d56a0d2165188fde231736196b48714dc082feb` |  |
