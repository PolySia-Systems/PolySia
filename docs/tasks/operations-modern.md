# Operations and shared visual system

This record preserves the scope and commands used for the revisions below. See the [subsequent review](../reviews/workspace-migration.md) for its disposition and [project state](../project-state.md) for active assignments.

Base `fe7455755cbea9c8351ffe303d61defa86ed6312`. Executor owns Operations and shared visual definitions. The coordinator owns independent review and integration. Initial checkpoint 30 minutes, investigation limit 90 minutes. Stop at a qualified candidate on Helsinki project `polysia-ops-modern`, port 19924.

The owner needs to identify the installed workspace, determine readiness and financial authority, prepare and verify a recovery copy, and distinguish an available update from a failed lookup. At base, the earlier capture gave equal visual weight to backup, update and runtime and put readiness at the far edge away from its description. Backup and update had two independent browser implementations at base. The current behavior contract requires a known release ID and confirmation after uncertain submission.

Q01 and A10 require one asset-backed workflow, clear status and observation time, keyboard use, responsive 390/1366 captures and accessible recovery on asset failure. A12 requires actual runtime identity and actionable diagnostics. The A17 subset requires durable update state after reopening and preservation of the last confirmed state after transport failure. Reuse the shipped React components, local DM Sans, chart-column mark, Base UI controls, OpenAPI validation, existing host controller and protected backup path. Funded authority, host replacement and private owner installation are outside this packet.

## Qualification of the installed candidate

Application `94e450e30ef5031656f0e387ae15271918dba41a`, image `sha256:7a118f7860f864d6a1476ffe9370dea1800eac0bc36c2ed4a622d5a0e0fcae83`. At the qualification checkpoint the executor read and acknowledged the coordinator's revised contracts at `fcb8bd0119d407205754a5109d48f89ad287ad25`. The QA service reported CPython 3.14.10, PostgreSQL 18.7 (Debian 18.7-1.pgdg13+5), schema 1, NautilusTrader 2.0.0rc10, polymarket-client 0.21.0, Shadow and live disabled. Laptop Windows Edge 158.0.4370.45, Codex CLI 0.147.0 and Git 2.56.1.windows.1.

| Criteria | Raw result |
| --- | --- |
| Q01/A10 | Eight installed browser tests passed in 28.7 s. Tested widths 320, 390, 768 and 1366 CSS pixels. No document overflow. Zero tested axe A/AA violations at 390 and 1366. Keyboard activation retained focus on Prepare backup and Tab reached the actual download. Mutations during blocked-module diagnosis and retry numbered zero. |
| A10/A12 | Status and CLI agreed on the installation and full source revision. Missing entry assets expose service health, retry and the host status command. Failed update lookup exposes read-only diagnostics. Controlled interrupted submission produced one POST. No second install control appeared until a successful status read. Failed status refresh retained the last known target, detail and observation time. |
| A12/A17 backup | Edge downloaded 10,986 bytes. The browser test recomputed SHA-256 `6cd80f337ce47e6b8b3355bf550ccdef7cba533d9e8ccdec4dd608fe6c9a4e3f`. An interrupted response and an incorrect digest retained the preceding backup. A separate CLI snapshot, independently checked by sha256sum, returned 10,986 bytes and `4b25fdef41b290620609b9dbd27f6ca470725ecdf5918b441998eac8adf405c8`. CLI restore created `polysia-r-66afc10c0834407fa3adef4b378510` with db as its only service, schema 1, entries paused and zero supervised runs. |
| A17 update recovery | Staged protected archive `fe7455755cbea9c8351ffe303d61defa86ed6312`, image `sha256:df3d7fd77f81b41c10893891026d3b3de7dbe6a622118184e1fee690cd7081c2` as a controlled offer on QA. With the normal maintenance read lock held, the actual installed browser sent one release request, received HTTP 200 / requested and closed. A new page showed failed with the target SHA and “A workspace operation is still in progress. Retry once it completes.” The operator issued rollback after the lock released. The same durable ID `615bcd12d8d5473dbfe80fab06a3fe46` returned rolled_back. Both app and worker images, the current symlink and healthy CLI output identified the original 94e450e build. The host interlock stopped the attempted switch before the target took over. |
| G00/A10/A18 route subset | Removed the duplicate HTML, two mutation scripts, independent Operations stylesheet, asset registrations and mode switch. Readiness, request, update and archive validation remain under their existing owners. No npm dependencies changed. Replaced the second-renderer tests with checks of the supported diagnostic and recovery workflow. |

Self-critique of the first render found an isolated final navigation item on mobile and an overly prominent runtime panel on desktop. The final render uses balanced navigation rows and gives the runtime a plum heading on a light ledger. At narrow width the financial boundary and backup precede runtime details. The backup action, read-only diagnostics and update observation time remain distinct. The actual views are [390 pixels](../design/evidence/operations-modern-mobile.png) and [1366 pixels](../design/evidence/operations-modern-desktop.png). The [board](../design/board.html) labels a historical two-wallet observation with its exact USDC and timestamp. The original captured reference images remain under their original names.

An intermediate shell conversion damaged Unicode punctuation. The final candidate restores UTF-8 and checks the rendered UTC timestamp. An initial run after a local SSH tunnel exit failed at connection establishment. The final run first confirmed the exact build over its replacement tunnel. UI/UX Pro Max's local “keyboard focus async actions” search returned loading buttons and focus states. Impeccable's Operate and craft-floor guidance informed the comparative inspection.

### Reproduce

On the laptop, create a Git archive of the exact candidate and upload it to the designated isolated installation.

```powershell
$rev = '94e450e30ef5031656f0e387ae15271918dba41a'
git archive --format=tar.gz -o "$env:TEMP/operations-$rev.tgz" $rev
scp "$env:TEMP/operations-$rev.tgz" Hetzner-Finland-Helsinki-01:/opt/polysia-ops-modern/
ssh -nNT -o BatchMode=yes -o ExitOnForwardFailure=yes -L 127.0.0.1:19924:127.0.0.1:19924 Hetzner-Finland-Helsinki-01
```

On Helsinki, build only the isolated project. Use a fresh private destination for each backup.

```sh
rev=94e450e30ef5031656f0e387ae15271918dba41a
cd /opt/polysia-ops-modern
mkdir -p "releases/$rev"
tar -xzf "operations-$rev.tgz" -C "releases/$rev"
cd "releases/$rev"
export POLYSIA_PROJECT=polysia-ops-modern POLYSIA_PORT=19924
docker compose up --build --wait -d db app
python3 tools/ops.py status --json
umask 077
proof=/opt/polysia-ops-modern/qa-recovery
mkdir -p -m 700 "$proof"
python3 tools/maintenance.py backup "$proof/ops-94e450e.sql" --project "$POLYSIA_PROJECT" > "$proof/backup.json"
sha=$(python3 -c 'import json,sys; print(json.load(open(sys.argv[1]))["sha256"])' "$proof/backup.json")
printf '%s  %s\n' "$sha" "$proof/ops-94e450e.sql" | sha256sum -c
python3 tools/maintenance.py restore "$proof/ops-94e450e.sql" --sha256 "$sha"
```

The update drill used the [supported host procedure](../recovery.md#apply-an-operator-staged-application-update). The current symlink pointed to the candidate, both candidate services were running and the protected comparison archive existed in releases. After staging, the executor held an ordinary maintenance read lock for 22 seconds while activating **Install staged release**, closing the tab and opening Operations in a fresh tab. Reproduce in a disposable project with the same build and image identities.

```sh
previous=fe7455755cbea9c8351ffe303d61defa86ed6312
image=$(docker image inspect "polysia-ops-modern-qualified:$previous" --format '{{.Id}}')
python3 tools/release_update.py --project "$POLYSIA_PROJECT" --port "$POLYSIA_PORT" enable
python3 tools/release_update.py --project "$POLYSIA_PROJECT" --port "$POLYSIA_PORT" stage "$previous" "$image"
docker compose exec -T app python -c 'import fcntl,os,time; fd=os.open("/run/polysia-update/state",os.O_RDONLY); fcntl.flock(fd,fcntl.LOCK_SH); print("lock held",flush=True); time.sleep(22)'
python3 tools/release_update.py --project "$POLYSIA_PROJECT" --port "$POLYSIA_PORT" rollback
python3 tools/ops.py status --json
docker inspect polysia-ops-modern-app-1 polysia-ops-modern-shadow-worker-1 --format '{{.Image}}'
readlink -f /opt/polysia-ops-modern/current
```

```powershell
cd tests/browser
npm ci --ignore-scripts --no-audit
$env:POLYSIA_TEST_URL='http://127.0.0.1:19924'
$env:POLYSIA_BROWSER_CHANNEL='msedge'
npm test -- react-operations.spec.js workspace-design.spec.js owner-backup.spec.js
```

The isolated app and db remain available for review. The restored database is stopped. The QA update watcher and QA worker were stopped after recovery. Private archives remain outside Git. The owner installation was untouched. Independent visual review, integrated acceptance, human usability and assistive-technology testing are outside this executor's evidence. Second-host recovery and funded reconciliation remain unverified.
