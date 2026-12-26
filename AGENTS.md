# Working on Mortmain

For people and coding agents.

## Check everything with one command

```sh
npm ci && npm run prove
```

It needs Node 22.12 or newer and internet access, nothing else. It runs on Stellar testnet with accounts it makes itself, takes about 100 seconds and exits with 1 if a claim does not hold.

## Commands

| | |
|---|---|
| `npm test` | TypeScript tests, offline, a few seconds |
| `npm run typecheck` | Types of all packages, scripts, the proof and the example |
| `npm run build` | Builds the SDK and the CLI. `npm ci` already does it |
| `cargo test` | Contract tests, including random sequences |
| `bash scripts/build-wasm.sh` | Rebuilds the contract. `git diff artifacts` must stay empty |
| `npm run prove:future` | What happens when the network changes its rules. Needs Docker, takes about 3 minutes |
| `npm run web` | The site on this computer, on testnet |
| `npm run e2e -w apps/web` | Visits the site with a real browser and a software passkey, live, about 3 minutes. Needs `npx playwright install chromium` once |
| `uv run packages/sdk/vectors/check.py` | The second implementation of `SPEC.md`, in Python, against the test vectors. Needs [uv](https://docs.astral.sh/uv/) |
| `npx tsx examples/deposit-address.ts` | The example of the README, live |
| `npx tsx scripts/check-footprint.ts` | Compares our renewals with what the network would build |
| `npx tsx scripts/render-proof.ts` | Updates the generated parts of `README.md` and `proof/README.md` |

The contract needs the Rust toolchain in `rust-toolchain.toml`, which rustup installs by itself, and Stellar CLI 30.1.0. If the CLI is a different version, set `STELLAR_CLI_VERSION=30.1.0` for `cargo test`.

## Where things are

- `contracts/forwarder`: the contract. `invariants.rs` holds the property that matters most.
- `packages/sdk/src`: `plan` (what an address is), `derive` (plan to chain), `birth`, `schedule` (what is due), `client` (network), `address` (open, renew, deliver), `courier` (send), `history` and `audit`.
- `packages/cli/src`: the commands and their output. What they do to the network is in the SDK; `keep` and `send` only repeat it and survive a server that does not answer.
- `apps/web/src`: a static site without a server. `engine` is the trip as a state machine and what it does on testnet, the rest is pages.
- `prove`: one function per lane in `lanes.ts`, running side by side. `future.ts` has the lanes for the private network.

## Rules

- **The derivation is frozen.** Any change to `derive.ts`, `resources.ts`, `birth.ts` or the plan encoding changes every hash, and existing addresses could no longer be recomputed. Such a change needs a new version in `SPEC.md` and new vectors. If `derive.test.ts` fails on the vectors, the code is wrong, not the vectors.
- **The contract has no admin and cannot be upgraded.** A new build is a new forwarder with a new hash in `network.ts`. Old addresses stay with the old one.
- **Never build or run a plan before `validatePlan`.** Plans read from the network were written by strangers.
- **Never submit a renewal that would fail.** A failed one is used up. `renew` restores storage, checks the reserve and rehearses first.
- **Numbers in the README are generated.** Change the source and run `render-proof.ts`; CI refuses anything else.
