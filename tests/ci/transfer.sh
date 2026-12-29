#!/usr/bin/env bash
# Keep the release and the test runner separate. Never transfer local state or databases.
set -euo pipefail
bundle="$RUNNER_TEMP/transfer"
case "$1" in
  pack)
    mkdir "$bundle"
    docker save polysia-ci-tested-app "$POLYSIA_TEST_IMAGE" | zstd -T0 -1 > "$bundle/images.zst"
    tar -C "$RUNNER_TEMP" -cf - npm polysia-release/frontend/{node_modules,generator/node_modules,src/generated} |
      zstd -T0 -1 > "$bundle/browser.zst"
    (cd "$bundle" && sha256sum images.zst browser.zst > hashes)
    echo "digest=$(sha256sum "$bundle/hashes" | cut -d' ' -f1)" >> "$GITHUB_OUTPUT"
    du -h "$bundle"/*.zst
    ;;
  load)
    cd "$bundle"
    printf '%s  hashes\n' "$TRANSFER_SHA" | sha256sum -c -
    sha256sum -c hashes
    zstd -dc images.zst | docker load
    test "$(docker image inspect -f '{{.Id}}' polysia-ci-tested-app)" = "$APP_IMAGE"
    test "$(docker image inspect -f '{{.Id}}' "$POLYSIA_TEST_IMAGE")" = "$TEST_IMAGE"
    docker tag "$APP_IMAGE" "$POLYSIA_PROJECT-app"
    if [[ $2 != recovery && $2 != execution ]]; then
      zstd -dc browser.zst | tar -C "$RUNNER_TEMP" -xf -
      export PATH="$RUNNER_TEMP/npm/node_modules/.bin:$PATH"
      test "$(npm --version)" = "$(node -p 'require("../polysia-release/tests/host/package.json").engines.npm')"
      if [[ $2 != backend ]]; then
        cd "$RUNNER_TEMP/polysia-release/frontend"
        node node_modules/@playwright/test/cli.js install --with-deps chromium --only-shell
      fi
    fi
    ;;
  *) exit 2 ;;
esac
