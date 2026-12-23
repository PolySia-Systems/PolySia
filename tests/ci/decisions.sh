#!/usr/bin/env bash
set -euo pipefail
test "$POLYSIA_TEST_PROJECT" = "polysia-recovery-qa-${POLYSIA_TEST_REVISION:0:12}"
test -z "$(docker compose ps -q --status running shadow-worker)"
export POLYSIA_TEST_EFFECTS=1 POLYSIA_TEST_SHADOW=1
export POLYSIA_REPLAY_FILE="$RUNNER_TEMP/replay.json"
node --input-type=module -e 'import {verifyReplay} from "./frontend/tests/target.mjs"; verifyReplay(process.env)'
docker compose -f compose.yaml -f tests/ci.compose.yaml run --rm --no-deps -T app \
  python -c "from tests.installed_shadow import seed; seed()"
(cd frontend && npm run required -- shadow)
docker compose -f compose.yaml -f tests/ci.compose.yaml run --rm --no-deps -T app \
  python -c "from tests.installed_shadow import verify; verify()"
# Attach the test-only receiver to the very revision the installed Replay matched.
image=$(docker inspect -f '{{.Image}}' "$(docker compose ps -q app)")
fixture=$(docker compose run --rm --detach --no-deps --pull never \
  --publish 127.0.0.1:18764:8000 --volume "$PWD/tests:/app/tests:ro" \
  -e POLYSIA_TEST_PROJECT -e POLYSIA_TEST_REVISION -e POLYSIA_TEST_DATABASE=1 \
  --volume "$POLYSIA_REPLAY_FILE:/tmp/replay.json:ro" \
  app python -m tests.installed_shadow)
trap 'docker stop "$fixture" || exit 1' EXIT
test "$(docker inspect -f '{{.Image}}' "$fixture")" = "$image"
export POLYSIA_TEST_FIXTURE="$fixture" POLYSIA_TEST_URL=http://127.0.0.1:18764
curl --noproxy '*' -fsS --retry 12 --retry-all-errors --retry-delay 1 --retry-max-time 25 \
  --max-time 5 "$POLYSIA_TEST_URL/health" >/dev/null
(cd frontend && npm run required -- execution)
docker exec "$fixture" python -c "from tests.installed_shadow import verify_execution; verify_execution()"
