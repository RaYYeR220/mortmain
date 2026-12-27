# Recorded proof

A failure code such as `tx_bad_auth` is a pass: that action had to be refused, for exactly that reason. This page is generated from [`mainnet.json`](mainnet.json), [`recorded.json`](recorded.json) and [`future.json`](future.json).

## On Stellar mainnet

2 real USDC went all the way round on 2026-12-27, in one run of [`round-trip.ts`](../scripts/round-trip.ts). The passkey was made in software, and the part of the exchange was played by an account of ours.

| Step | |
|---|---|
| A wallet is created whose only signer is a passkey | [transaction](https://stellar.expert/explorer/public/tx/f6773d8ca2ac9e1a5be77e85bb567f28e93930725f72cbd394ffa21dc3b38771) |
| The address is born, and its key loses all power in the same transaction | [transaction](https://stellar.expert/explorer/public/tx/3b8e1440f64f40409c1f96d1cd8c1c56fe9757c1719a83697ea5ac975fe1a461) |
| Its first renewal runs | [transaction](https://stellar.expert/explorer/public/tx/6d2acb806f1ec245b8985d685328c5af0c2148b18ebca9fb1de646342768203c) |
| The dollars are bought on Stellar’s own exchange and arrive at the address | [transaction](https://stellar.expert/explorer/public/tx/062b5af02cf5ca11e80c6cdd6cbb02eefbd498bd6ae4e12c89a524498aba9deb) |
| They are delivered to the wallet | [transaction](https://stellar.expert/explorer/public/tx/6ce2dbbd3d1dfe4b96b38869103f4fdc4acff9c271ed8e27b000a2f32110ca58) |
| A courier is opened for the way back | [transaction](https://stellar.expert/explorer/public/tx/a852c74e2c5756504f33e0c80da5cf41895be4c41c8226570b48c92a6397cd1a) |
| The passkey signs a payment to the courier | [transaction](https://stellar.expert/explorer/public/tx/5721e64a7e8560e7dc1b29d8d22b35e09f04b5e7171229b1f7a44095603daf90) |
| The courier pays the other side, with the memo it asked for, and deletes itself | [transaction](https://stellar.expert/explorer/public/tx/bbab58909282fb92702fc59e499eb1a1ca8bac6d364fb7e7803dc1042b659974) |
| The dollars go back to the address, for anybody to try to take | [transaction](https://stellar.expert/explorer/public/tx/9f83055848b4ee01eef75f1980d5f61fedf9bf635e0aa9742a6637ca387c790e) |

Address [`GALCSAUGEK4DIYXJ5DBYNGACRYSC7JFTNWTXGC673JQZW4KHRMP2CJAW`](https://stellar.expert/explorer/public/account/GALCSAUGEK4DIYXJ5DBYNGACRYSC7JFTNWTXGC673JQZW4KHRMP2CJAW), wallet `CC7BJTELK3OGXN2ENA3KFP7YIAESGEEW2DNIPQJMZRYZY3GLUHOWBOJK`, forwarder `CCFN764XEEK7V4TGQMJ3FDD6F34I3HY3OTAJPN32AF24C5F4X2VIC3S2`. The code is the one that the proofs below are about.

## On Stellar testnet

One run of `npm run prove -- --save`, 2026-12-27: **63 of 63 claims held** in 95 seconds, 29 of them with a transaction of their own. Run `npm run prove` to get your own.

Forwarder `CBTTS5ZFEEO4PLICYAAV7DZTTTBR5GWE7EKAEAI7MYL6RBMX3RPBFABS`, code `5b3771771abc853f1721924e6a99b27db6d58a1232e08806b39563fe73458400`.

### The code on the network is the code in this repository

| Claim | Result | |
|---|---|---|
| sha256 of the wasm in this repository | `5b3771771abc853f1721924e6a99b27db6d58a1232e08806b39563fe73458400` |  |
| the forwarder on the network runs that code | `5b3771771abc853f1721924e6a99b27db6d58a1232e08806b39563fe73458400` |  |

### Exchange to passkey wallet and back

| Claim | Result | |
|---|---|---|
| passkey wallet created (OpenZeppelin smart account) | `ok` | [transaction](https://stellar.expert/explorer/testnet/tx/f62f527e4d353e5f272c1a7da807ff19afb13d38c4167e273dda2d38ce0a8352) |
| deposit address opened for it | `ok` | [transaction](https://stellar.expert/explorer/testnet/tx/4e4d5b53cde9935dfb73f9cb81335f640d0c80350030a27b3c1388711eb81cac) |
| exchange withdraws to the deposit address | `ok` | [transaction](https://stellar.expert/explorer/testnet/tx/5dc1683f6d25e685351e1750bc6f87a47fc33aa871e117a6bcf929c64a1d2424) |
| stranger delivers it | `ok` | [transaction](https://stellar.expert/explorer/testnet/tx/2a44382a8a36e45a66a275a6b203576d9ee79252544fce030353845b49ce4c79) |
| passkey wallet holds | `5` |  |
| courier opened, key dead from the start | `ok` | [transaction](https://stellar.expert/explorer/testnet/tx/aab074afa1ee850aece907ccf1b12056c5f12e1fa6b6e0a3cbe8d5751ee54c04) |
| the wallet checks the courier before paying it | `pass` |  |
| passkey signs, wallet pays the courier | `ok` | [transaction](https://stellar.expert/explorer/testnet/tx/974df448a4f30d4613b6b19db9e906cd278c1153e72ad17bb978bb4aa9b87519) |
| courier pays the exchange, with the memo | `ok` | [transaction](https://stellar.expert/explorer/testnet/tx/c5434bb3fab71dbe1bcb73980b55bfad44d68cfd75b3be61b05ad1c62d87d838) |
| exchange has its money back | `20` |  |
| courier still exists | `false` |  |

### Money arrives even after every permission ran out

| Claim | Result | |
|---|---|---|
| address opened, key dead from the start | `ok` | [transaction](https://stellar.expert/explorer/testnet/tx/5d91f553fbab96a05b83bbf61dfd5ea7a29096c4699ce6c1224464af8e7dfa5d) |
| exchange pays it like any account | `ok` | [transaction](https://stellar.expert/explorer/testnet/tx/4d4d263a75746ea3e069471c9629c0a8c8ec2a334cfe0c8fe2ab13f15e3671e1) |
| stranger delivers it to a wallet that is not deployed yet | `ok` | [transaction](https://stellar.expert/explorer/testnet/tx/85f02ebe26e13fe6c832e0cebf47232a0ffab28c92f2502f748cc593d9845e86) |
| wallet holds | `5` |  |
| stranger still has | `20` |  |
| exchange pays again after the permission ran out | `ok` | [transaction](https://stellar.expert/explorer/testnet/tx/9f2c7d7e183b238b933a3617bdc0622b44ec31136377bd7a0bfa4adf208532f7) |
| money waits on the address | `5` |  |
| stranger catches up on missed renewals | `true` | [transaction](https://stellar.expert/explorer/testnet/tx/b856b1af36cb15f6556330934fc811ac2b7fa5c32a530ea60286873ffad0a70f) |
| delivered after catching up | `ok` | [transaction](https://stellar.expert/explorer/testnet/tx/ae76c0478bf6f6bc4c12e3205bb1ade4c65da6383d145dc66eed73f7ca076087) |
| delivered after catching up | `ok` | [transaction](https://stellar.expert/explorer/testnet/tx/d2500a49e637ec21ffd1d62b7840902d9e21c950ea0f80cceade9a10dfe850b2) |
| wallet holds | `10` |  |
| XLM reserve is untouched | `6` |  |

### Renewals that live longer than the network allows

| Claim | Result | |
|---|---|---|
| address opened with renewals 200 days long, 180 are allowed | `ok` | [transaction](https://stellar.expert/explorer/testnet/tx/8c6702ad3f4d3d4cf3005522d537ce40c353262cb18b6c9ae1187b36538fe52b) |
| the first renewal took its next shorter lifetime | `9096831` |  |
| somebody pays it | `ok` | [transaction](https://stellar.expert/explorer/testnet/tx/f0d1c48c55439319a235afbbe138317bf72868b5502383c532d9a0f87206b151) |
| delivered | `ok` | [transaction](https://stellar.expert/explorer/testnet/tx/65813880171298c598396f4363a97a735ce5b599a7011999582dadafd09e688a) |
| wallet holds | `5` |  |
| a renewal that cannot work is caught before it is spent | `allowance_error` |  |

### Attacks that have to fail

| Claim | Result | |
|---|---|---|
| address opened for 100 years | `ok` | [transaction](https://stellar.expert/explorer/testnet/tx/dda4b12b8571f7e0a0ab69ad84e34a1d4bbaf4fde985d9e001a096bc08132661) |
| take the money with the real private key | `tx_bad_auth` |  |
| give the key its power back | `tx_bad_auth` |  |
| approve a thief on the token contract | `tx_bad_auth` |  |
| delete the account | `tx_bad_auth` |  |
| run the next renewal 80 days early | `tx_too_early` |  |
| replay the first renewal | `tx_bad_seq` |  |
| (control) an account can bind itself once | `ok` | [transaction](https://stellar.expert/explorer/testnet/tx/31b06daae02a934b2ef6fa6a5ba3f8f61e18cdd416c7cdfac9ac13ececfe4ee9) |
| point a bound account to another wallet | `plan_mismatch` |  |
| deliver a token the address never accepted | `token_not_listed` |  |
| money is still there | `5` |  |
| audit of this address | `sound` |  |
| audit when one number of the plan is changed | `broken` |  |

### A dishonest creator, and the audit that catches it

| Claim | Result | |
|---|---|---|
| (known attack) a dishonest creator can steal like this | `ok` | [transaction](https://stellar.expert/explorer/testnet/tx/5e8f2ee3217b296e88af80bf09a4d8250486dcb280d7e427fae1f289d6e84524) |
| the audit refuses that address | `broken` |  |
| and names the reason | `born-clean` |  |

### The exchange cannot take the money

| Claim | Result | |
|---|---|---|
| the check before sending warns | `That address does not accept USDC.` |  |
| delivery to an exchange that cannot take it | `payment_no_trust` | [transaction](https://stellar.expert/explorer/testnet/tx/67aa6e3cb996b396ed23c7fa02ccd91bd3ebaf2e007cd79d993b7ded24332e0e) |
| money goes back to the wallet | `ok` | [transaction](https://stellar.expert/explorer/testnet/tx/e2d17a356d3c725f7fb000baa48cf2eba399a752baaebd1edd66ddff36255a11) |
| wallet holds | `5` |  |
| courier deletes itself and frees its reserve | `ok` | [transaction](https://stellar.expert/explorer/testnet/tx/018a85b4d190945fe21428ac144432ceae125fc3d76b61e42da7ba1589c982e3) |

### Somebody tries to block a courier

| Claim | Result | |
|---|---|---|
| a stranger cannot block a delivery with a speck of dust | `ok` | [transaction](https://stellar.expert/explorer/testnet/tx/b485395a19846731cc1cfd8035492971fd291ed4daf09422697f35d32262e607) |
| close the courier before the refund ran | `tx_bad_seq` |  |
| refund clears the dust | `ok` | [transaction](https://stellar.expert/explorer/testnet/tx/46018125e3b3697c9e3b8c37b1641fa505fbafdc3ef6a3fe339251d858ec593e) |
| then the courier can delete itself | `ok` | [transaction](https://stellar.expert/explorer/testnet/tx/d9b2f7114d8304227d30d83dff3cdadf6eb2345646039b1484afd253a3e1cf72) |

### The optional recovery key

| Claim | Result | |
|---|---|---|
| address opened with a recovery key | `ok` | [transaction](https://stellar.expert/explorer/testnet/tx/5df33c202fa5bf5a3a356ebc1ea5772fc98e319c3685d60253bff2c84f0cb5c7) |
| the audit warns about it | `warn` |  |
| use the key while the address is in service | `tx_bad_min_seq_age_or_gap` |  |
| a stranger triggers the recovery | `tx_bad_auth` |  |
| the key takes over after a long silence | `ok` | [transaction](https://stellar.expert/explorer/testnet/tx/2a3bd4a97705d4259a799dfe31c17f785b181d0db175bc5220b5cae42abd0c76) |
| and can move the money | `ok` | [transaction](https://stellar.expert/explorer/testnet/tx/5f40e00447286b4b8a61c3fc5b6a0e6e3bcd85aba93213cbc91e98ad3155bd0f) |

### Anybody can rebuild the chain

| Claim | Result | |
|---|---|---|
| 456 renewals recomputed from on-chain data alone | `d255f9f0d9fac526a6d4472d2ad192dc67bc8eb4064ed4fd28b4fc8d0659d103` |  |

## On a private network whose rules change

One run of `npm run prove:future -- --save`, 2026-12-27: **27 of 27 claims held** in 197 seconds. The network runs in Docker and is gone afterwards, so there are no links here. Same contract, same code.

### Everything was archived, and the storage limit is as low as it can get

| Claim | Result | |
|---|---|---|
| forwarder, its code and the token are archived | `3` |  |
| address opened for 100 years, after restoring them | `ok` |  |
| the first renewal took the shortest of its four lifetimes | `750073` |  |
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
