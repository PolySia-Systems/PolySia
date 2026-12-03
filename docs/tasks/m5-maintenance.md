# M5 operational backup and restore

This record preserves the scope and commands used for the revisions below. See the [subsequent review](../reviews/m5-owner-backup.md) for its disposition and [project state](../project-state.md) for active assignments.

Base `527a55653223ca037e7ce4e039b1f6d7dd623306` incorporates the accepted task revision to include the M2 Shadow store. The executor owns the operator maintenance CLI, recovery instructions, and isolated qualification drill on branch `codex/maintenance`. The coordinator owns integration and independent review.

Deliver the operator portion of Q02, A12 and A17. A trusted owner must be able to take a private, consistent snapshot, recover it from an independently kept copy into a new database with no active worker, inspect unchanged workspace and financial history, and retry after corruption without touching existing storage. Restored runs must retain commitments, pause entries and invalidate prior poll ownership. Defer update orchestration, funded reconciliation, UI maintenance and actual replacement hardware. Use the existing PostgreSQL 18 tools, Compose socket isolation, Shadow state and report. Check progress at 30 minutes and change approach or report a concrete blocker by 90 minutes.

## Helsinki qualification on 2026-12-02

**Status** Partial. Qualified candidate `8398660f78feae2492e6dda7a8561ac16664dbae`. Installed code came from a Git archive of `723d7b9` plus the test-only change in `8398660`. The installed SHA-256 values were `f5c123e5ff4c44587f418af93e90a95df50db5d0bdea3f942f6615078460ef30` for the CLI and `693fbc17398b006484492f889490cd10cddfa753e8690e63390adf71ae612398` for the fixture. The laptop used Windows and Codex CLI 0.147.0. Helsinki used Linux x86_64, Docker Compose 5.8.0, host Python 3.14.4, application CPython 3.14.10 and PostgreSQL/pg_dump 18.7 (Debian 18.7-1.pgdg13+5).

Run from the installed checkout. The recorded source checkout is `/opt/polysia-maint-qa-a419`. A repeat needs a new QA project, private artifact directory and free port.

```sh
umask 077
export POLYSIA_PROJECT=polysia-maint-qa-a419
A=/opt/polysia-maint-artifacts-a419
install -d -m 700 "$A"
mkdir -m 700 archives
python3 tools/ops.py setup
docker compose run --rm --no-deps -T -v "$PWD/tests:/qa:ro" -e PYTHONPATH=/app app python /qa/maintenance_workspace.py seed >archives/source.json
python3 tools/maintenance.py backup "$A/source.dump" --project "$POLYSIA_PROJECT" >archives/backup.json
stat -c '%a %s' "$A/source.dump"
docker compose exec -T -u nobody db pg_dump --version
```

The original mode-600 file contained 20,846 bytes. SCP over the designated protected SSH connection copied the synthetic dump to the owner-restricted laptop location `%LOCALAPPDATA%/PolySia/maintenance-qa-a419/owner-copy.dump`. PowerShell `Get-FileHash -Algorithm SHA256` matched the source receipt. SCP then returned this independent copy to `$A/returned.dump`, which was given mode 600.

```sh
SUM=de8a1d0263a9705ca5bb0512c9cd56d3bcaef49c6071d8cfa934e8ce6f135340
python3 tools/maintenance.py restore "$A/returned.dump" --sha256 "$SUM" >archives/restored.json
export POLYSIA_PROJECT=polysia-r-516cc6f6770d431b8cbadba45c01c6
export POLYSIA_PORT=19837
docker compose ps --services
python3 tools/ops.py setup
docker compose run --rm --no-deps -T -v "$PWD/tests:/qa:ro" -e PYTHONPATH=/app app python /qa/maintenance_workspace.py compare <archives/source.json
python3 tools/ops.py shadow worker --cycles 1
docker compose restart db
docker compose up -d --wait db
python3 tools/ops.py start
python3 tools/ops.py status --json
docker compose run --rm --no-deps -T -v "$PWD/tests:/qa:ro" -e PYTHONPATH=/app app python /qa/maintenance_workspace.py compare <archives/source.json
curl -fsS http://127.0.0.1:19837/api/workspace >archives/http-workspace.json
```

Raw observations from both comparisons and the worker:

```json
{"cash":"44.344000","history_preserved":true,"intents":3,"open_shares":"10.00","period":"month","receivables":"4.00","reserved":"9.999000","runs":2}
{"polls":[],"subscriptions":0}
```

Initially only `db` ran. After the explicit start, readiness returned `ready=true`, `live_enabled=false`, `schema=1` and the generated environment name. The restored HTTP workspace exactly equaled the original workspace object, with one saved selection and one draft. The fixture compared each run's complete journal prefix, observations, intents/results, configuration, unchanged economic fields and fresh interlocks. Previous worker generation checks rejected the restored run. The two pre/post source exports both hashed to `27e809e4f8d782f234e9846bc778428bcbed3c3f8fd125b15837f73a664d7a40`.

### Failure and recovery

```sh
cp "$A/returned.dump" "$A/import-fault.dump"
echo 'SELECT 1 / 0;' >> "$A/import-fault.dump"
python3 tools/maintenance.py restore "$A/import-fault.dump" --sha256 "$SUM"
python3 tools/maintenance.py backup "$A/returned.dump" --project polysia-maint-qa-a419
POLYSIA_LIVE_ENABLED=true python3 tools/maintenance.py restore "$A/returned.dump" --sha256 "$SUM"
FAULT_SUM=$(sha256sum "$A/import-fault.dump" | cut -d' ' -f1)
python3 tools/maintenance.py restore "$A/import-fault.dump" --sha256 "$FAULT_SUM"
python3 tools/maintenance.py restore "$A/returned.dump" --sha256 "$SUM" >archives/retry.json
```

Checksum mismatch, destination reuse, live mode and the forced import fault each returned nonzero. The fault with its own matching test digest reached the target SQL transaction. Following rollback, Docker label queries returned zero containers and zero volumes for the failed project `polysia-r-97a0a4313903460b9bf9ff712a4b23`. The clean retry succeeded as `polysia-r-38f419c9265b4830b81bf6a5ba8ce0`. A temporary unknown storage table in the source QA database also caused backup to fail with no resulting archive.

**Resources and limits** The source and first restored QA projects are stopped. Their volumes and owner-only test artifacts are retained for independent review. The successful retry project was removed after inspection. The host-loss drill used an independent laptop copy and a new database/volume on the same Helsinki host. Second-host recovery, funded reconciliation, owner maintenance UI and update orchestration remain unverified. Next, independently review the frozen candidate and recheck compatibility when integrating changes to the schema or supervision model.

## Installed release visibility

At `6312cddd36a34e56ac294439cdbae142f155c076`, health JSON, the operator CLI and Operations displayed the same embedded Git archive revision and installed engine/SDK versions on Helsinki. Chrome at 375 and 1280 pixels displayed the revision, NautilusTrader 2.0.0rc10 and polymarket-client 0.21.0 without horizontal overflow. A working-copy build has no embedded commit. The displayed source revision is informational; artifact trust and a durable owner-triggered update require separate evidence.
