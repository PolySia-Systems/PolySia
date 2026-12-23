#!/usr/bin/env bash
set -euo pipefail
app=$(docker compose ps -q app)
worker=$(docker compose ps -aq shadow-worker)
test "$(docker inspect -f '{{.Image}}' "$app")" = "$APP_IMAGE"
test "$(docker inspect -f '{{.Image}}' "$worker")" = "$APP_IMAGE"
if [[ $(docker inspect -f '{{.State.Running}}' "$worker") == true ]]; then
  docker compose stop shadow-worker
fi
if [[ $1 == monitored ]]; then python3 tools/ops.py monitoring stop; fi
docker compose stop app
test "$(docker inspect -f '{{.State.ExitCode}}' "$app")" = 0
test "$(docker inspect -f '{{.State.ExitCode}}' "$worker")" = 0
