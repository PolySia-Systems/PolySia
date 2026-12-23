#!/usr/bin/env bash
set -euo pipefail
test "$POLYSIA_TEST_PROJECT" = "polysia-recovery-qa-${POLYSIA_TEST_REVISION:0:12}"
test "$POLYSIA_PROJECT" = "$POLYSIA_TEST_PROJECT"
# Check both services, their physical database and all socket users before the only test writer.
PYTHONPATH=tools python3 - <<'PY'
import os, ops
ops.verify_install(os.environ["POLYSIA_PROJECT"], os.environ["POLYSIA_PORT"], os.environ["POLYSIA_TEST_REVISION"])
PY
image=$(docker inspect -f '{{.Image}}' "$(docker compose ps -q app)")
export POLYSIA_TEST_URL=http://127.0.0.1:18764 POLYSIA_TEST_EFFECTS=1
fixture=$(docker compose run --rm --detach --no-deps --pull never \
  --publish 127.0.0.1:18764:8000 --volume "$PWD/tests:/app/tests:ro" \
  -e POLYSIA_TEST_PROJECT -e POLYSIA_TEST_REVISION -e POLYSIA_TEST_DATABASE=1 \
  app python -m tests.installed_research serve)
trap 'docker stop "$fixture" || exit 1' EXIT
test "$(docker inspect -f '{{.Image}}' "$fixture")" = "$image"
# The published port can reset connections while the installed Python process imports.
# Retry only this readiness read. Playwright verifies the exact target before any action.
curl --noproxy '*' -fsS --retry 12 --retry-all-errors --retry-delay 1 --retry-max-time 25 \
  --max-time 5 "$POLYSIA_TEST_URL/health" >/dev/null
export POLYSIA_TEST_FIXTURE="$fixture"
cd frontend
npm run required -- research
docker exec "$fixture" python -m tests.installed_research verify
