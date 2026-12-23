#!/usr/bin/env bash
# The serial reference and the parallel trial run exactly the same tests.
set -euo pipefail
export PATH="$RUNNER_TEMP/npm/node_modules/.bin:$PATH"
export POLYSIA_TEST_PRELOADED_IMAGE="$APP_IMAGE"
lane=$1
echo "::group::$lane"
trap 'echo "::error::Failed $lane at $SECONDS s. Reproduce with bash tests/ci/lane.sh $lane on the archived QA build."' ERR
test "$POLYSIA_TEST_PROJECT" = "$POLYSIA_PROJECT"
test "$POLYSIA_PROJECT" = "polysia-recovery-qa-${POLYSIA_TEST_REVISION:0:12}"
test "$(docker image inspect -f '{{.Id}}' "$POLYSIA_PROJECT-app")" = "$APP_IMAGE"
test "$(docker image inspect -f '{{.Id}}' "$POLYSIA_TEST_IMAGE")" = "$TEST_IMAGE"
test "$(cat polysia/release.txt)" = "$POLYSIA_TEST_REVISION"

if [[ $PARALLEL == true && $lane != prepare && $lane != recovery ]]; then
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
    if [[ $PARALLEL == true ]]; then bash tests/ci/shutdown.sh monitored; fi
    ;;
  browser)
    bash tests/ci/browser.sh
    bash tests/ci/research.sh
    bash tests/ci/appearance.sh
    if [[ $PARALLEL == true ]]; then bash tests/ci/shutdown.sh monitored; fi
    ;;
  backend)
    docker compose stop shadow-worker
    bash tests/ci/backend.sh
    if [[ $PARALLEL == true ]]; then bash tests/ci/shutdown.sh plain; fi
    ;;
  decisions)
    docker compose stop shadow-worker
    bash tests/ci/decisions.sh
    if [[ $PARALLEL == true ]]; then
      bash tests/ci/shutdown.sh plain
    else
      bash tests/ci/shutdown.sh monitored
    fi
    ;;
  recovery)
    if [[ $PARALLEL == true ]]; then
      bash tests/ci/recovery.sh fresh
    else
      bash tests/ci/recovery.sh serial
    fi
    ;;
  *) exit 2 ;;
esac
python3 tests/ci/evidence.py record "$lane"
echo "::endgroup::"
