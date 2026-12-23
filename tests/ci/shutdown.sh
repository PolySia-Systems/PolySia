#!/usr/bin/env bash
set -euo pipefail
app=$(docker compose ps -q app)
worker=$(docker compose ps -aq shadow-worker)
test "$(docker inspect -f '{{.Image}}' "$app")" = "$APP_IMAGE"
test "$(docker inspect -f '{{.Image}}' "$worker")" = "$APP_IMAGE"
if [[ $(docker inspect -f '{{.State.Running}}' "$worker") == true ]]; then
  # Compose reports "running" while Python may still be importing the SDK.
  # PID 1 ignores an early TERM. Wait for the worker to install its handler.
  docker exec -i "$worker" python - <<'PY'
from pathlib import Path
from signal import SIGTERM
from time import monotonic, sleep

deadline = monotonic() + 30
while True:
    status = dict(line.split(":", 1) for line in Path("/proc/1/status").read_text().splitlines())
    if int(status["SigCgt"], 16) & (1 << (SIGTERM - 1)):
        break
    if monotonic() >= deadline:
        raise SystemExit("Shadow worker never registered the shutdown handler")
    sleep(0.1)
PY
  docker compose stop shadow-worker
fi
check_exit() {
  local state
  state=$(docker inspect -f '{{.State.Status}}:{{.State.ExitCode}}:{{.RestartCount}}' "$1")
  echo "$2 shutdown (status:exit:restarts) $state"
  test "$state" = exited:0:0
}
check_exit "$worker" shadow-worker
if [[ $1 == worker ]]; then exit 0; fi
if [[ $1 == monitored ]]; then python3 tools/ops.py monitoring stop; fi
docker compose stop app
check_exit "$app" app
