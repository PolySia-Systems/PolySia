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
# An additional disposable project exercises a real interrupted DB creation
# and a tag change between preflight and Compose using the same tested image.
(
  export POLYSIA_PROJECT="$POLYSIA_PROJECT-retry"
  export POLYSIA_PORT=18767
  test -z "$(docker image ls -q "$POLYSIA_PROJECT-app")"
  test -z "$(docker compose ps -aq)"
  test -z "$(docker volume ls -q --filter "label=com.docker.compose.project=$POLYSIA_PROJECT")"
  test -z "$(docker network ls -q --filter "label=com.docker.compose.project=$POLYSIA_PROJECT")"
  cleanup_retry() {
    docker compose down --volumes &&
      docker image rm "$POLYSIA_PROJECT-app:latest" >/dev/null
  }
  trap 'result=$?; trap - EXIT; cleanup_retry || result=1; exit "$result"' EXIT
  docker image tag "$APP_IMAGE" "$POLYSIA_PROJECT-app:latest"
  docker compose create --no-build db
  db=$(docker compose ps -aq db)
  test "$(docker inspect -f '{{.State.Status}}' "$db")" = created
  PYTHONPATH="$target/tools" python3 -B - <<'PY'
import os
from unittest.mock import patch
import ops, workspace

project, port, image = (os.environ[k] for k in ("POLYSIA_PROJECT", "POLYSIA_PORT", "APP_IMAGE"))
with workspace.claim(project):
    # Reach the real, empty DB but interrupt immediately before application
    # schema initialization; then simulate the prior owner script not finishing.
    interruption = RuntimeError("interrupted before application initialization")
    with patch.object(ops, "application", side_effect=interruption):
        try:
            ops.setup(project, install=True, image_id=image)
        except RuntimeError as error:
            assert error is interruption
        else:
            raise AssertionError("Expected the interrupted initialization")
    db = ops.compose(project, "ps", "-q", "db", capture=True).strip()
    def sql(statement):
        return workspace.docker("exec", "--user", "postgres", db, "psql", "-XqAt",
                                "-v", "ON_ERROR_STOP=1", "-d", "polysia", "-c", statement)
    sql("ALTER DATABASE polysia OWNER TO postgres")
    sql("CREATE TABLE public.install_retry_sentinel (value integer)")
    sql("INSERT INTO public.install_retry_sentinel VALUES (17)")
    try:
        ops.setup(project, install=True, image_id=image)
    except ops.InstallError as error:
        assert "existing database objects" in str(error)
    else:
        raise AssertionError("Unexpected owner repair on populated storage")
    assert sql("SELECT value FROM public.install_retry_sentinel") == "17"
    # Remove strictly synthetic evidence on this disposable CI project.
    sql("DROP TABLE public.install_retry_sentinel")
    revision, selected, running = ops.setup(project, install=True, image_id=image)
    assert selected == image and not running
    assert sql("SELECT pg_get_userbyid(datdba) FROM pg_database WHERE datname=current_database()") == "nobody"
    assert ops.compose(project, "ps", "-q", "db", capture=True).strip() == db
    before = sql("SELECT instance_id::text FROM public.schema_metadata")
    original = ops.compose
    def retag(*args, **kwargs):
        # The reference was already checked; the application must still use
        # its immutable image, not the unrelated, now-tagged database image.
        workspace.docker("image", "tag", workspace.inspect("container", db)["Image"], project+"-app:latest")
        try:
            return original(*args, **kwargs)
        finally:
            workspace.docker("image", "tag", image, project+"-app:latest")
    with patch.object(ops, "compose", side_effect=retag):
        ops.start(project, port, None, expected_image=image)
    ops.verify_install(project, port, revision, expected_image=image)
    app = original(project, "ps", "-q", "app", capture=True).strip()
    worker = original(project, "ps", "-q", "shadow-worker", capture=True).strip()
    for container in (app, worker):
        assert workspace.inspect("container", container)["Image"] == image
    # Simulate interruption between runtime container creations. Only the
    # disposable worker is removed; the DB and app must survive the retry.
    original(project, "rm", "--stop", "--force", "shadow-worker")
    assert ops.setup(project, install=True, image_id=image) == (revision, image, False)
    ops.start(project, port, None, expected_image=image)
    ops.verify_install(project, port, revision, expected_image=image)
    assert original(project, "ps", "-q", "db", capture=True).strip() == db
    assert original(project, "ps", "-q", "app", capture=True).strip() == app
    assert sql("SELECT instance_id::text FROM public.schema_metadata") == before
PY
  test "$(docker compose ps -q db)" = "$db"
)
echo "Verified original candidate install, identical retry, Docker daemon restart, interrupted DB/runtime creation and immutable-image start."
