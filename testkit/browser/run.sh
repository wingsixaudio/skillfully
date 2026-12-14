#!/usr/bin/env bash
# Start a fresh hub and run one real-browser test against it. For a plugin's own test, from anywhere:
#
#   <the platform>/testkit/browser/run.sh <chromium|webkit> <test.py> [folder for pictures, or ""] [hub arguments]
#
# The hub is this platform's, started from its source with the simulated devices and nothing kept from
# before. What follows the first three is given to it as it is: name the plugin under test with
# --plugin=<its folder>. A hub started this way reads no store unless it is given one.
#
# The test is written with kit.py, beside this file. Needs Deno, Python and Playwright.
set -euo pipefail

browser=${1:?which browser: chromium or webkit}
test=$(cd "$(dirname "${2:?the test to run}")" && pwd)/$(basename "$2")
shots=${3:-}
shift; shift; [ $# -gt 0 ] && shift
# A plugin's folder is named from where the test was started, and the hub is started from the platform.
args=()
for a in "$@"; do
  case "$a" in
    --plugin=*) args+=("--plugin=$(cd "${a#--plugin=}" && pwd)") ;;
    *) args+=("$a") ;;
  esac
done
[ -n "$shots" ] && { mkdir -p "$shots"; shots=$(cd "$shots" && pwd); }
kit=$(cd "$(dirname "$0")" && pwd)
cd "$kit/../.."

port=${PORT:-8098}
data=$(mktemp -d)
store=()
printf '%s\n' "${args[@]:-}" | grep -q '^--store=' || store=(--no-store)
deno run --allow-net --allow-read --allow-env=HOME,DENO_DIR,SYSTEMROOT,LOCALAPPDATA,USERPROFILE --allow-write="$data" --allow-run \
  core/main.ts --act=sim-console,sim-switch --port="$port" --data="$data" --no-updates "${store[@]}" "${args[@]}" >"$data/hub.log" 2>&1 &
hub=$!
trap 'kill "$hub" 2>/dev/null || true; rm -rf "$data"' EXIT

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
BROWSER="$browser" PYTHONPATH="$kit${PYTHONPATH:+:$PYTHONPATH}" python3 "$test" "http://127.0.0.1:$port" "$code" "$shots" || status=$?
# What the hub said is worth reading when a test fails.
[ "$status" -eq 0 ] || { echo "--- the hub's own output ---"; tail -40 "$data/hub.log"; }
exit "$status"
