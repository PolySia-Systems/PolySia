#!/usr/bin/env bash
set -euo pipefail
docker compose exec -T app python -c "from pathlib import Path; assert Path('/app/polysia/ui/index.html').is_file() and not Path('/app/polysia/static').exists()"
# The installed settings exercise persisted Dark. Require the exact bootstrap
# attribute as well as every other byte of the shipped entry.
sed 's/data-workspace-appearance="system"/data-workspace-appearance="dark"/' \
  frontend/dist/index.html > "$RUNNER_TEMP/expected-dark.html"
grep -q 'data-workspace-appearance="dark"' "$RUNNER_TEMP/expected-dark.html"
curl --noproxy '*' -fsS --max-time 10 "$POLYSIA_TEST_URL/" | cmp - "$RUNNER_TEMP/expected-dark.html"
while IFS= read -r path; do
  code=$(curl --noproxy '*' -sS --max-time 10 -o /dev/null -w '%{http_code}' "$POLYSIA_TEST_URL$path")
  test "$code" = 404
done < tests/retired-paths.txt
dashboard="${XDG_STATE_HOME:-$HOME/.local/state}/polysia/$POLYSIA_PROJECT/dashboards/overview.json"
python3 - "$dashboard" "$POLYSIA_TEST_URL" <<'PY'
import json, sys
from pathlib import Path
links = json.loads(Path(sys.argv[1]).read_text())["links"]
assert any(link["url"] == sys.argv[2] + "/health" for link in links)
PY
