# mortmain-sdk

Opens, checks, renews and uses Stellar deposit addresses that nobody holds a key to. Each one delivers to a single smart wallet.

```ts
import { Client, TESTNET, audit, openAddress, usdc } from 'mortmain-sdk';

const client = new Client(TESTNET);
const funder = await client.throwawayAccount(); // on mainnet: your own Keypair

const { ok, address } = await openAddress(client, { to: 'C…', assets: [usdc(TESTNET)], funder });
const { verdict } = await audit(client, address); // 'sound'
```

| | |
|---|---|
| `openAddress` | Creates an address and runs its first renewal |
| `audit` | Checks every guarantee of any address against the network |
| `loadChain`, `renew`, `sweepAll` | Rebuild the renewals from public data, run the ones that are due, deliver what arrived |
| `openCourier`, `checkCourier`, `advance` | Pay an exchange from a smart wallet, memo included, with a way back |
| `relayer` | Sends what a smart wallet has signed, and pays the fee. Fits the relayer slot of `smart-account-kit` |
| `deriveChain`, `newPlan` | The construction itself, without a network |

The construction is specified in [SPEC.md](https://github.com/RaYYeR220/mortmain/blob/main/SPEC.md). `vectors/v1.json` in this package has test vectors for other implementations. Read [SECURITY.md](https://github.com/RaYYeR220/mortmain/blob/main/SECURITY.md) before you use it with real money.
