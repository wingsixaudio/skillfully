#!/usr/bin/env bash
# Run a command while every processor is kept busy, the way a shared build machine is on a bad day.
#   tools/under-load.sh deno task test
#   BUSY_PER_CORE=2 tools/under-load.sh tests/browser/run.sh chromium
#
# A test that asserts on a moment, where it should assert on an outcome, passes on a quiet machine and
# fails on a busy one. This makes the machine busy on purpose, so that test is found on a schedule and
# not by whoever opens the next pull request.
#
# One busy process per processor is the default. Much more than that and the test of the processor limit
# cannot pass, and it is right not to: a plugin that spins is stopped for using half a processor, and on a
# machine this crowded it never gets half of one.
set -uo pipefail

cores=$(getconf _NPROCESSORS_ONLN 2>/dev/null || nproc 2>/dev/null || echo 2)
busy=$((cores * ${BUSY_PER_CORE:-1}))
pids=()
for _ in $(seq 1 "$busy"); do
  (while :; do :; done) &
  pids+=($!)
done
trap 'kill "${pids[@]}" 2>/dev/null' EXIT
echo "under-load: $busy busy processes on $cores processors"

"$@"
