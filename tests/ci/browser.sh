#!/usr/bin/env bash
set -euo pipefail
cd frontend
image=$(docker inspect -f '{{.Image}}' "$(docker compose -f ../compose.yaml ps -q app)")
docker run --rm --network none "$image" python -c "from pathlib import Path; assert not any(Path('/app', p).exists() for p in ('tests', 'frontend', 'tools/tests'))"
mkdir dist
docker compose -f ../compose.yaml cp app:/app/polysia/ui/. "$PWD/dist/"
docker run --rm --network none "$image" cat /app/assets.sha256 > "$RUNNER_TEMP/build-assets.txt"
check_assets() {
  find dist -type f -print0 | LC_ALL=C sort -z | xargs -0 sha256sum > "$RUNNER_TEMP/assets.txt" || return 2
  cmp "$RUNNER_TEMP/build-assets.txt" "$RUNNER_TEMP/assets.txt"
}
# A renamed leftover in the installed copy must invalidate the build receipt.
test ! -e dist/unreferenced.svg
printf '<svg/>' > dist/unreferenced.svg
if check_assets 2>/dev/null; then exit 1; else test "$?" = 1; fi
rm dist/unreferenced.svg
check_assets
curl --noproxy '*' -fsS --max-time 10 "$POLYSIA_TEST_URL/" | cmp - dist/index.html
preview=$(docker run --rm --detach --publish 127.0.0.1:18791:18791 \
  -v "$PWD/../tests:/app/tests:ro" -v "$PWD/dist:/app/frontend/dist:ro" \
  "$image" python -m tests.discovery_preview --container --port 18791)
trap 'docker stop "$preview" || exit 1' EXIT
curl --noproxy '*' -fsS --retry 12 --retry-all-errors --retry-delay 1 --max-time 5 http://127.0.0.1:18791/ >/dev/null
POLYSIA_SAMPLE_CONTAINER=1 npm run required -- controlled
# Retain hashes of the controlled Discovery views. No raw browser outputs in public artifacts.
printf 'PRIVATE-TEST-MARKER' > test-results/private-note.png
for view in desktop-{light,dark} phone-{light,dark}{,-chart} type-200-{375,720,1440,chart} \
            two-traders last-verified phone-{details,comparison,volume} extreme-320 double-text loading \
            saved-picks comparison-preview columns-{wide,narrow} study-{wide,summary,phone} costs-{1440,320}; do
  files=(test-results/discovery-*/"$view.png")
  test "${#files[@]}" = 1 && test -s "${files[0]}" || exit 1
  digest=$(sha256sum "${files[0]}" | cut -d' ' -f1)
  printf '%s  %s.png\n' "$digest" "$view" >> "$RUNNER_TEMP/discovery.txt"
done
if grep -Eq 'PRIVATE-TEST-MARKER|private-note' "$RUNNER_TEMP/discovery.txt"; then exit 1; fi
