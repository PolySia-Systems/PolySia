#!/usr/bin/env bash
set -euo pipefail
run_native() {
  local owner=$1
  local options=()
  if [[ $POLYSIA_SPLIT == true ]]; then options=(-e "POLYSIA_PYTHON_OWNER=$owner"); fi
  docker compose -f compose.yaml -f tests/ci.compose.yaml run --rm --no-deps -T \
    -e GITHUB_ACTIONS -e POLYSIA_CASE_RECEIPT=1 -e POLYSIA_TEST_RUN "${options[@]}" app \
    python -m tests.required_unittest tests | tee "$RUNNER_TEMP/$owner.log"
}
if [[ $1 == execution ]]; then
  test "$POLYSIA_SPLIT" = true
  run_native execution
  exit
fi
image=$(docker inspect -f '{{.Image}}' "$(docker compose ps -q app)")
docker run --rm --network none "$image" python -m polysia.api.export --stdout | cmp - contracts/polysia.openapi.json
(
tar -cf - Dockerfile pyproject.toml uv.lock tools/sync.py polysia | docker build --target core -t polysia-ci-core -
export POLYSIA_TEST_IMAGE=polysia-ci-core
docker compose -f compose.yaml -f tests/ci.compose.yaml run --rm --no-deps -T -e POLYSIA_CASE_RECEIPT=1 -e POLYSIA_TEST_RUN app python - <<'PY' | tee "$RUNNER_TEMP/detached.log"
import json
from pathlib import Path
from tests.required_unittest import detached
from tests.test_research_decisions import ResearchDecisions
from tests.test_owner_backup import Archive, readiness_server, request
from tests.qa_database import database_enabled
assert database_enabled("POLYSIA_TEST_DATABASE")
assert not any(Path(p).exists() for p in ("polysia/ui", "frontend", "brand", "node_modules"))
with readiness_server() as port:
    assert request(port, "/") == (404, b"Page not found.")
    code, data = request(port, "/api/workspace")
    assert code == 200 and "preferences" in json.loads(data)
if not detached(ResearchDecisions, Archive("test_headless_health_and_retired_routes")):
    raise SystemExit(1)
PY
)
run_native backend
docker compose -f compose.yaml -f tests/ci.compose.yaml run --rm --no-deps -T app \
  python -m tests.api_samples | (cd frontend && node tests/installed-contracts.mjs)
