#!/usr/bin/env bash
set -euo pipefail
release="$RUNNER_TEMP/polysia-release"
# Host checks use the checkout. Frontend writes only Docker-ignored
# dependencies and generated output. Only Quick Install touches Compose.
(
  trap 'echo "::error::host failed at $SECONDS s"' ERR
  node tests/host/required-host.js
  python3 -c 'from tests.required_unittest import check, Path, json; print(json.dumps(check(Path("tools/tests"), plan=True)))' > "$RUNNER_TEMP/host.json"
  POLYSIA_CASE_RECEIPT=1 python3 -m tests.required_unittest tools/tests | tee "$RUNNER_TEMP/host.log"
  python3 -m tests.coverage_changes "$POLYSIA_BASE_SHA" HEAD
  echo "Host checks complete at $SECONDS s"
) &
host=$!
(
  trap 'echo "::error::frontend failed at $SECONDS s"' ERR
  cd "$release/frontend"
  npm_version=$(node -p 'require("../tests/host/package.json").engines.npm')
  test "$(node -p 'require("./package.json").packageManager')" = "npm@$npm_version"
  npm install --prefix "$RUNNER_TEMP/npm" --no-fund --no-audit --ignore-scripts "npm@$npm_version"
  export PATH="$RUNNER_TEMP/npm/node_modules/.bin:$PATH"
  test "$(npm --version)" = "$npm_version"
  npm ci --no-fund --no-audit --ignore-scripts
  npm ci --prefix generator --ignore-scripts --no-fund --no-audit
  npm run lint && touch "$RUNNER_TEMP/lint.ok" || exit 1
  npm run typecheck
  npm run architecture && touch "$RUNNER_TEMP/architecture.ok" || exit 1
  npm run verify-contracts
  npm run verify-browser
  echo "Frontend preparation complete at $SECONDS s"
) &
frontend=$!
(
  trap 'echo "::error::install failed at $SECONDS s"' ERR
  cd "$release"
  time python3 tools/ops.py install
  python3 tools/ops.py status --json
  node --input-type=module -e 'import {verifyOrigin} from "./tests/host/verify-target.js"; await verifyOrigin(process.env.POLYSIA_TEST_URL)'
  echo "Installation complete at $SECONDS s"
  app=$(docker compose ps -q app)
  worker=$(docker compose ps -q shadow-worker)
  image=$(docker inspect -f '{{.Image}}' "$app")
  test "$image" = "$(docker inspect -f '{{.Image}}' "$worker")"
  docker image tag "$image" polysia-ci-tested-app
  docker compose exec -T app python -c "from importlib.util import find_spec; assert not any(find_spec(name) for name in ('hypothesis', 'httpx2', 'grimp', 'setuptools'))"
  time docker build --target uv -t polysia-ci-build-uv .
  time docker build -f tests/Dockerfile --build-context qa-uv=docker-image://polysia-ci-build-uv \
    --build-arg APP_IMAGE=polysia-ci-tested-app -t "$POLYSIA_TEST_IMAGE" .
  native='import ckzg, hashlib, pathlib; print(hashlib.sha256(pathlib.Path(ckzg.__file__).read_bytes()).hexdigest())'
  test "$(docker compose exec -T app python -c "$native")" = "$(docker run --rm --network none "$POLYSIA_TEST_IMAGE" python -c "$native")"
  docker run --rm --network none -v "$PWD/tests:/app/tests:ro" "$POLYSIA_TEST_IMAGE" \
    python -m unittest -f tests.test_architecture
  docker run --rm --network none -v "$PWD/tests:/app/tests:ro" "$POLYSIA_TEST_IMAGE" \
    python -c 'from tests.required_unittest import check, Path, json; print(json.dumps(check(Path("tests"), plan=True)))' > "$RUNNER_TEMP/backend.json"
  echo "Architecture verified at $SECONDS s"
  touch "$RUNNER_TEMP/python-architecture.ok"
) &
install=$!
# Let independent diagnostics finish before teardown.
failed=0
for pid in "$host" "$frontend" "$install"; do
  wait "$pid" || failed=1
done
exit "$failed"
