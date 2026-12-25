#!/usr/bin/env bash
# Builds the forwarder and records the hash that every deposit address depends on.
# The release workflow runs the same build on GitHub and attests the same hash (SEP-55).
set -euo pipefail
cd "$(dirname "$0")/.."
out="$(mktemp -d)"
trap 'rm -rf "$out"' EXIT
stellar contract build --locked --optimize --package mortmain-forwarder \
  --meta source_repo=github:RaYYeR220/mortmain --out-dir "$out"
cp "$out/mortmain_forwarder.wasm" artifacts/mortmain_forwarder.wasm
# Written out by hand, because sha256sum marks binary files differently on Windows.
hash="$(sha256sum artifacts/mortmain_forwarder.wasm | cut -c1-64)"
printf '%s  mortmain_forwarder.wasm\n' "$hash" | tee artifacts/SHA256SUMS
