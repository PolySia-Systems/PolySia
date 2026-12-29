#!/usr/bin/env bash
set -euo pipefail
export PATH="$RUNNER_TEMP/npm/node_modules/.bin:$PATH"
export POLYSIA_TEST_PRELOADED_IMAGE="$APP_IMAGE"
lane=$1
echo "::group::$lane"
trap 'echo "::error::Failed $lane on $POLYSIA_TEST_REVISION at $SECONDS s. Reproduce with bash tests/ci/lane.sh $lane on the archived QA build."' ERR
test "$POLYSIA_TEST_PROJECT" = "$POLYSIA_PROJECT"
test "$POLYSIA_PROJECT" = "polysia-recovery-qa-${POLYSIA_TEST_REVISION:0:12}"
test "$(docker image inspect -f '{{.Id}}' "$POLYSIA_PROJECT-app")" = "$APP_IMAGE"
test "$(docker image inspect -f '{{.Id}}' "$POLYSIA_TEST_IMAGE")" = "$TEST_IMAGE"
test "$(cat polysia/release.txt)" = "$POLYSIA_TEST_REVISION"

if [[ $lane != prepare && $lane != recovery ]]; then
  if [[ $lane == browser ]]; then
    python3 tools/ops.py install
  else
    python3 tools/ops.py setup
    python3 tools/ops.py start
  fi
  PYTHONPATH=tools python3 - <<'PY'
import os, ops
ops.verify_install(os.environ["POLYSIA_PROJECT"], os.environ["POLYSIA_PORT"], os.environ["POLYSIA_TEST_REVISION"])
PY
fi

case "$lane" in
  prepare)
    docker run --rm --network none "$APP_IMAGE" cat /app/assets.sha256 > "$RUNNER_TEMP/manifest.txt"
    bash tests/ci/shutdown.sh monitored
    ;;
  browser)
    bash tests/ci/browser.sh
    bash tests/ci/research.sh
    bash tests/ci/appearance.sh
    bash tests/ci/shutdown.sh monitored
    ;;
  backend)
    docker inspect -f '{{.Id}}' "$(docker compose ps -q db)" > "$RUNNER_TEMP/database.id"
    bash tests/ci/shutdown.sh worker
    bash tests/ci/backend.sh
    bash tests/ci/shutdown.sh plain
    ;;
  decisions)
    bash tests/ci/shutdown.sh worker
    bash tests/ci/decisions.sh
    bash tests/ci/shutdown.sh plain
    ;;
  recovery)
    bash tests/ci/recovery.sh
    ;;
  *) exit 2 ;;
esac
python3 tests/ci/evidence.py record "$lane"
echo "::endgroup::"
