#!/usr/bin/env bash
set -euo pipefail
test "$(git rev-parse HEAD)" = "$POLYSIA_TEST_REVISION"
project="polysia-recovery-qa-${POLYSIA_TEST_REVISION:0:12}"
printf 'POLYSIA_PROJECT=%s\nPOLYSIA_TEST_PROJECT=%s\n' "$project" "$project" >> "$GITHUB_ENV"
release="$RUNNER_TEMP/polysia-release"
mkdir "$release"
git -c core.autocrlf=false archive HEAD -o "$RUNNER_TEMP/source.tar"
tar -xf "$RUNNER_TEMP/source.tar" -C "$release"
test "$(cat "$release/polysia/release.txt")" = "$POLYSIA_TEST_REVISION"
if [[ -n ${EVENT_BASE_SHA:-} ]]; then
  base=$EVENT_BASE_SHA
  if [[ ! $base =~ ^[0-9a-f]{40}$ || $base =~ ^0+$ ]]; then base=$(git rev-parse HEAD^); fi
  git diff --check "$base" HEAD
  echo "POLYSIA_BASE_SHA=$base" >> "$GITHUB_ENV"
fi
