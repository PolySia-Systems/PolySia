#!/usr/bin/env bash
set -euo pipefail
release="$RUNNER_TEMP/polysia-release"
failed=0
if [ -f "$release/deploy/monitoring/compose.yaml" ]; then
  POLYSIA_MONITOR_PORT=18766 \
  POLYSIA_MONITOR_SECRET="${XDG_STATE_HOME:-$HOME/.local/state}/polysia/$POLYSIA_PROJECT/grafana-password" \
    docker compose --env-file /dev/null -p "$POLYSIA_PROJECT-monitor" -f "$release/deploy/monitoring/compose.yaml" down --volumes || failed=1
fi
if [ -f "$release/compose.yaml" ]; then
  docker compose --project-directory "$release" down --volumes || failed=1
fi
exit "$failed"
