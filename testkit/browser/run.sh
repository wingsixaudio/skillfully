#!/usr/bin/env bash
# Start a fresh hub and run one real-browser test against it. For a plugin's own test, from anywhere:
#
#   <the platform>/testkit/browser/run.sh <chromium|webkit> <test.py> [folder for pictures, or ""] [arguments]
#
# The hub is this platform's, started from its source with the simulated devices and nothing kept from
# before. What follows the first three is for it, apart from three that start something beside it:
#
#   --plugin=<folder>  the plugin under test. Given more than once, each is loaded
#   --with-store       a pretend store, signed with a key of its own, that the hub reads in place of the real one
#   --with-lamp        a pretend lamp on the network, for a device added from that store
#   --with-model       a pretend model, for the hub's agent, so no key and no real model are needed
#   --with-starter     the screens and the skill a hub comes with, if they have been fetched. Without it the
#                      hub has only the plugins named, so a plugin's test meets the same hub everywhere
#
# The test is told where each of those is (STORE_PORT, LAMP_PORT, MODEL_PORT) and where the hub keeps its data
# (HUB_DATA). Without --with-store the hub reads no store at all.
#
# The test is written with kit.py, beside this file. Needs Deno, Python and Playwright.
set -euo pipefail

browser=${1:?which browser: chromium or webkit}
test=$(cd "$(dirname "${2:?the test to run}")" && pwd)/$(basename "$2")
shots=${3:-}
shift; shift; [ $# -gt 0 ] && shift
# A plugin's folder is named from where the test was started, and the hub is started from the platform.
args=()
with_store="" with_lamp="" with_model="" with_starter=""
for a in "$@"; do
  case "$a" in
    --plugin=*) args+=("--plugin=$(cd "${a#--plugin=}" && pwd)") ;;
    --with-store) with_store=1 ;;
    --with-lamp) with_lamp=1 ;;
    --with-model) with_model=1 ;;
    --with-starter) with_starter=1 ;;
    *) args+=("$a") ;;
  esac
done
[ -n "$shots" ] && { mkdir -p "$shots"; shots=$(cd "$shots" && pwd); }
kit=$(cd "$(dirname "$0")" && pwd)
cd "$kit/../.."

port=${PORT:-8098}
data=$(mktemp -d)
started=()
trap 'kill "${started[@]}" 2>/dev/null || true; rm -rf "$data"' EXIT

store_port=${STORE_PORT:-7008}
if [ -n "$with_store" ]; then
  # A stand-in for the plugin store, so the test does not depend on the real one being up.
  deno run --no-prompt --allow-net="127.0.0.1:$store_port" --allow-read testkit/browser/pretend_store.ts "$store_port" >"$data/store.log" 2>&1 &
  started+=($!)
  # It signs its list with a key it makes at start. The hub is told the public half.
  store_key=""
  for _ in $(seq 1 120); do
    store_key=$(sed -n 's/^KEY //p' "$data/store.log" | head -1)
    [ -n "$store_key" ] && break
    sleep 0.5
  done
  if [ -z "$store_key" ]; then
    cat "$data/store.log"
    echo "the pretend store did not start"
    exit 1
  fi
  args+=("--store=http://127.0.0.1:$store_port/index.json" "--store-key=$store_key" "--store-every=1")
else
  args+=(--no-store)
fi

[ -n "$with_starter" ] || args+=(--no-starter)

deno run --allow-net --allow-read --allow-env=HOME,DENO_DIR,SYSTEMROOT,LOCALAPPDATA,USERPROFILE --allow-write="$data" --allow-run \
  core/main.ts --act=sim-console,sim-switch --port="$port" --data="$data" --no-updates "${args[@]}" >"$data/hub.log" 2>&1 &
started+=($!)

lamp_port=${LAMP_PORT:-7007}
if [ -n "$with_lamp" ]; then
  deno run --no-prompt --allow-net="127.0.0.1:$lamp_port" testkit/browser/pretend_lamp.ts "$lamp_port" >"$data/lamp.log" 2>&1 &
  started+=($!)
fi
model_port=${MODEL_PORT:-7009}
if [ -n "$with_model" ]; then
  deno run --no-prompt --allow-net="127.0.0.1:$model_port" testkit/browser/pretend_model.ts "$model_port" >"$data/model.log" 2>&1 &
  started+=($!)
fi

# A new hub prints the code that claims it. Wait for it.
code=""
for _ in $(seq 1 120); do
  code=$(grep -oE '^[[:space:]]+[A-Z2-9]{4}-[A-Z2-9]{4}[[:space:]]*$' "$data/hub.log" | tr -d '[:space:]' || true)
  [ -n "$code" ] && break
  sleep 0.5
done
if [ -z "$code" ]; then
  cat "$data/hub.log"
  echo "the hub did not start"
  exit 1
fi

status=0
BROWSER="$browser" HUB_DATA="$data" LAMP_PORT="$lamp_port" STORE_PORT="$store_port" MODEL_PORT="$model_port" \
  PYTHONPATH="$kit${PYTHONPATH:+:$PYTHONPATH}" PYTHONDONTWRITEBYTECODE=1 \
  python3 "$test" "http://127.0.0.1:$port" "$code" "$shots" || status=$?
# What the hub said is worth reading when a test fails.
[ "$status" -eq 0 ] || { echo "--- the hub's own output ---"; tail -40 "$data/hub.log"; }
exit "$status"
