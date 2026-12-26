# mortmain

Gives a passkey wallet on Stellar (`C…`) a classic deposit address (`G…`) that an exchange can pay. Nobody holds a working key to that address. It can send money to that one wallet and nowhere else, and anybody can keep it running.

```sh
npx mortmain audit GARYWCL7GPCYJCRTDT5QU3PXFE3DYVTT64C2HA77FZN7L65WKV7D7EEW
```

```sh
npx mortmain new --to C…           # open an address for this wallet
npx mortmain keep G…               # renew and deliver, again and again
npx mortmain send --from C… --to G… --amount 5 --memo 123456   # pay an exchange, memo included
npx mortmain --help
```

It runs on testnet unless told otherwise and makes a free test account to pay the fees. After `npm install -g mortmain` it is also a plugin of the Stellar CLI: `stellar mortmain audit G…`.

How it works, what was proven and what can go wrong: [github.com/RaYYeR220/mortmain](https://github.com/RaYYeR220/mortmain).
