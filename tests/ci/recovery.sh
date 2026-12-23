#!/usr/bin/env bash
set -euo pipefail
test "$POLYSIA_PROJECT" = "polysia-recovery-qa-${POLYSIA_TEST_REVISION:0:12}"
test "$POLYSIA_PROJECT" = "$POLYSIA_TEST_PROJECT"
if [[ $1 == serial ]]; then
  docker compose --env-file /dev/null --project-name "$POLYSIA_PROJECT" down --volumes
fi
python3 tools/ops.py setup
test "$(docker image inspect -f '{{.Id}}' "$POLYSIA_PROJECT-app")" = "$APP_IMAGE"
docker compose up --no-start --no-deps --no-build --pull never app shadow-worker
db=$(docker compose ps -q db)
db_id=$(docker inspect -f '{{.Id}}' "$db")
POLYSIA_TEST_IMAGE="$APP_IMAGE" POLYSIA_TEST_DB_ID="$db_id" POLYSIA_RECOVERY_TEST_DB=1 \
  python3 -B tools/tests/recovery.py | tee "$RUNNER_TEMP/recovery-receipt.txt"
