#!/usr/bin/env bash
# Qualify the actual original candidate download on a separate clean CI runner.
set -euo pipefail
target="$RUNNER_TEMP/candidate-install"
bundle="$RUNNER_TEMP/candidate.zip"
proof="$RUNNER_TEMP/receipt.zip"
test ! -e "$target"
test -z "$(docker image ls -q "$POLYSIA_PROJECT-app")"
gh api "repos/$GITHUB_REPOSITORY/actions/artifacts/$CANDIDATE_ID/zip" > "$bundle"
unset GH_TOKEN
# The final receipt is not uploaded until all qualification, including this check, passes.
python3 -m zipfile -c "$proof" "$RUNNER_TEMP/release-receipt.json"
digest="sha256:$(sha256sum "$proof" | cut -d' ' -f1)"
install=(python3 -B "$RUNNER_TEMP/polysia-release/tools/ops.py" install --candidate "$bundle" "$proof" "$digest" "$target")
time "${install[@]}"
cd "$target"
identity() {
  for service in db app shadow-worker; do
    cid=$(docker compose ps -q "$service") || return 1
    test -n "$cid" || return 1
    test "$(docker inspect -f '{{.HostConfig.RestartPolicy.Name}}' "$cid")" = unless-stopped || return 1
    docker inspect -f '{{.Id}} {{.Image}}' "$cid" || return 1
    if [[ $service != db ]]; then
      test "$(docker inspect -f '{{.Image}}' "$cid")" = "$APP_IMAGE" || return 1
    fi
  done
  instance=$(docker compose exec -T --user postgres db psql -XqAt -v ON_ERROR_STOP=1 -d polysia \
    -c 'SELECT instance_id::text FROM public.schema_metadata') || return 1
  [[ $instance =~ ^[0-9a-f-]{36}$ ]] || return 1
  printf '%s\n' "$instance"
}
before=$(identity)
time "${install[@]}"
test "$(identity)" = "$before"
# Exercise restart policies without recreating containers or resetting the workspace.
app=$(docker compose ps -q app)
worker=$(docker compose ps -q shadow-worker)
started_app=$(docker inspect -f '{{.State.StartedAt}}' "$app")
started_worker=$(docker inspect -f '{{.State.StartedAt}}' "$worker")
sudo systemctl restart docker
ready=false
for _ in {1..40}; do
  if python3 -B tools/ops.py status --json > "$RUNNER_TEMP/candidate-health.json" 2>/dev/null &&
      after=$(identity 2>/dev/null) && [[ $after == "$before" ]] &&
      restarted_app=$(docker inspect -f '{{.State.StartedAt}}' "$app" 2>/dev/null) &&
      restarted_worker=$(docker inspect -f '{{.State.StartedAt}}' "$worker" 2>/dev/null) &&
      [[ $restarted_app != "$started_app" && $restarted_worker != "$started_worker" ]] &&
      docker compose exec -T shadow-worker python -c 'from pathlib import Path; from time import monotonic; assert 0 <= monotonic() - int(Path("/dev/shm/polysia-scan").read_text()) <= 30' 2>/dev/null; then
    ready=true
    break
  fi
  sleep 3
done
test "$ready" = true
python3 -B -c 'import json, os; from pathlib import Path; s=json.loads(Path(os.environ["RUNNER_TEMP"],"candidate-health.json").read_text()); assert s["ready"] and s["mode"]=="shadow" and not s["live_enabled"] and s["release"]["source_revision"]==os.environ["POLYSIA_TEST_REVISION"]'
echo "Verified original candidate install, identical retry and Docker daemon restart."
