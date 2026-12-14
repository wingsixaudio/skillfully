#!/usr/bin/env bash
# Start a fresh hub and run the hub's own real-browser test against it: the whole first hour of a hub, from
# being claimed to its log.
#   tests/browser/run.sh chromium [folder for screenshots]
#   tests/browser/run.sh webkit
#
# The hub and everything beside it are started by the kit's launcher, the same one a plugin's own browser
# test in the store is run with.
set -euo pipefail
cd "$(dirname "$0")/../.."

# What a hub comes with is fetched from the store, if it is not here already.
deno task starter >/dev/null

PORT=${PORT:-8099} exec testkit/browser/run.sh "${1:-chromium}" tests/browser/screen_sandbox.py "${2:-}" \
  --with-store --with-lamp --with-model --with-starter
