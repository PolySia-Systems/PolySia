# Back up and recover the Shadow workspace

Use the trusted release on the supported Linux Docker Compose host. Restore product data from an owner-created backup. For disposable QA or development, rebuild the canonical database with only required fixtures.

## Match the release before recovery

For every populated workspace, keep its matching release and recovery tools. Qualify any server major transition separately. After a restore, confirm interrupted searches are stopped, earlier public reads remain charged and each retained check resolves to its dated source pages. In **Discovery → Buyer research → Scope and limits** open a restored schedule and inspect an earlier numbered check. Open **Review buyer evidence**. Verify the original picks, attempts and dates without fresh reads. Confirm there are no resume or cap actions. Retired and expired archives stay out of the list. A fresh request in the restored workspace requires its own authority.

Check the trusted source release, receipt and archive digest before restoring into a separate destination. Verify the archive header, PostgreSQL server major and schema independently. The [archive contract](../polysia/backup_contract.py) requires a v1 header naming PostgreSQL 19. The fresh installation uses the same pinned image for the server and dump client and requires schema 14. Stop on unknown provenance or any mismatch. Each draft revision must retain its original save receipt. A restore rotates the workspace identity. Historical references and pre-restore reviews cannot authorize new writes.

Never attach an old database or socket volume to another major, edit an archive header, or stage a database switch as an application update. A Git revert cannot restore the database. Keep the original release and storage available for recovery. Use a distinct project and free ports for new installations. If setup encounters resources of uncertain ownership, verify the original project, release, mounts and writers before proceeding.

## Database logs on a fresh installation

On a new project Docker keeps two rotating JSON log files per service (2 MB each) for PostgreSQL, the app and the worker. Inspect recent startup errors with `docker compose logs --tail 100 db` from the matching release and project. Save needed diagnostics privately before rotation.

The Compose file is part of the update compatibility check. Keep an existing installation on its matching release if the file differs. Qualify this change on a separate fresh project with a verified restore and paused entries. Preserve the original storage and rollback release. Never recreate the active database to change its log settings.

## Create and keep a recoverable copy

```sh
umask 077
mkdir -p -m 700 "$HOME/polysia-backups"
python3 tools/maintenance.py backup "$HOME/polysia-backups/workspace-001.dump" --project polysia-dev
```

The producer checks the PostgreSQL dump terminator and reports the byte count and SHA-256 separately from the SQL stream. The operator command verifies the staged file against that report before publishing. A missing or mismatched report leaves the destination unpublished. Confirm that the tool and installed image match, check storage and retry with a new filename.

The owner-only file contains a versioned header and plain SQL. Keep the matching application revision and JSON receipt (SHA-256, bytes and source project) in protected owner records. Transfer product backups by protected SSH to independent owner-controlled encrypted storage. Verify the copy against the original receipt.

Browser export refuses a workspace containing account evidence. Use the protected operator channel for authorized records. The archive protects read usage, permission revisions, financial mandates, immutable approved intents, remaining reservations and execution events. A restored instance starts with all new public requests and private access held. Earlier receipt references cannot authorize it. Keep controls held without independently retained, complete evidence of later restrictions and spent units. Never reconstruct permission from a login, wallet summary or old backup.

For queue capacity or wait expiry, allow traffic to drain. Check the host clock on a clock regression. Inspect the existing request on a duplicate. Never repeat a GET to repair a missing local acknowledgement. The transport can close its own proven unsent attempt or settle its known result, with one bounded local retry. An unsent charge counts as a start without a provider outcome.

An expired reader lease is unresolved. The installation refuses new admissions until the original owner reconciles the attempt with proof or the stopped operator independently verifies shutdown against the source lifetime and digest of all expired attempts. Active requests still prevent sealing. Stopped reconciliation preserves restrictions, charges, cooldowns and revocations and credits no provider success. A late duplicate has no effect. Operations counts starts and completions in their respective ten-second windows, with cumulative totals tracked separately. A delegated session reference identifies the original authority without exposing the proof. Older unattributed receipts remain unknown.

The [isolated drill](../tests/recovery_fixture.py) seals the stopped source after a later cap, pause and revocation. A separate test operator checks the original lifetime, target and final digest, continuity of limit revisions and terminal account evidence. [Recovery](../polysia/read_recovery.py) conservatively recharges outstanding public units for a fresh window and leaves private access held. There is no exposed release command for a protected installation. Losing both the source and the independent final record leaves the hold in place. [Execution recovery](../polysia/execution_recovery.py) requires a stopped source, the same operator and accounts, the exact backed-up posting prefix, original draft receipts and complete intervening restrictions. A new clone fences the source generation and starts stopped. No grant follows the archive. If a commitment remains uncertain, retain its reserve. A separately authorized operator can apply a verified absolute late result to that original intent only. Repeating the same observation posts no extra effect. Lost access, missing records or a conflicting cap require escalation to the account owner. A rollback cannot reverse an outside effect.

For a protected installation keep the final sealed record and archive off-host with integrity receipts independently authenticated by the recovery operator. Restrict access to that operator and the account obligation owner. Exclude credentials, keys, connection material and provider payloads. Keep the last proven recovery point and uninterrupted history through outstanding obligations and the applicable financial retention period. Replace an earlier point only after verifying the successor restore. The disposable drill tests the protocol. Protected off-host custody and authorized retrieval remain unverified.

The snapshot includes workspace settings, selections, strategy drafts, watched wallets, Shadow run state, intents, results, observations, journal, shared accounts and database sequences. It excludes OS accounts, SSH keys, Docker configuration, provider credentials and PostgreSQL roles. Treat the archive as sensitive, including names and associated public wallet addresses. The command accepts the supported schema and Shadow mode, requires an operator archive smaller than 320 MiB and refuses to replace an existing filename.

Browser downloads remain below 256 MiB. The web API header warns at 224 MiB. If a browser export fails or approaches its limit, use the private operator command above. CLI stderr warns at 288 MiB, before the exclusive 320 MiB operator ceiling. Neither a request parameter nor a preference can select the higher limit. The 32 MiB margin covers two increments like the measured 24,000-observation and journal fixture. Different payloads may exhaust it sooner. Measure disk space, growth and intervention time separately. Keep the verified copy and receipt, test a separate restore and review growth before adding runs.

## Restore into an independent installation

Recover owner SSH access and the matching trusted checkout separately. Use a supported Linux host with Docker Compose. Copy your archive into an owner-only directory outside the checkout and give the file mode 600. Recover the original digest from your protected receipt. Use only a trusted archive you created. A digest checks integrity, while the origin of the receipt establishes trust.

```sh
python3 tools/maintenance.py restore "$HOME/polysia-backups/workspace-001.dump" --sha256 "$ORIGINAL_SHA256"
```

For a replacement that will receive staged updates, first generate a fresh project name with `python3 -c 'import secrets; print("polysia-r-" + secrets.token_hex(15))'`. As the authorized operator, prepare the matching trusted archive in the root-controlled `/opt/<project>/releases/<revision>` and select it with `/opt/<project>/current`. Run the same restore command there with `--installation`. The database keeps this checkout’s initialization mount during later compatible application updates. A default randomly named clone stays bound to its original checkout. Never relabel a running clone or move its volumes to enable updates.

Keep the generated `project` from the receipt. Restore accepts no existing target and starts only PostgreSQL. The unprivileged database owner restores into new database and socket volumes.

- One transaction commits data, interlocks and a fresh workspace UUID. Read new control versions for each run or shared account. Versions from another restore of the same archive cannot authorize changes.
- Each run records `restored_paused`, a gap and a new generation. Entries pause. Supervisor and poll tokens clear. Inspect pending intents, reservations, lots, cash, receivables and results before release.

```sh
export POLYSIA_PROJECT="$RESTORED_PROJECT"
export POLYSIA_PORT=18778  # choose a free loopback port on this host
python3 tools/ops.py setup
python3 tools/ops.py shadow list
python3 tools/ops.py shadow export "$RESTORED_RUN_UUID"
python3 tools/ops.py start
python3 tools/ops.py status --json
```

Through the protected tunnel inspect selections and drafts in the [private API](architecture.md#workspace-api-contracts). Compare run IDs, cash, reservations and journal with snapshot-time owner records. Reconcile obligations including later activity outside the archive. Review current coverage before explicit Shadow resume. Only the owner can re-establish supervision. The archive restores neither funded authority nor credentials.

On a checksum error, retrieve the verified copy. A rejected import rolls back and the CLI removes its generated target. If a host interruption leaves a generated target visible, verify its project identity, keep it stopped and retry in a new project from the verified copy.

Check logical backup compatibility against [storage identity](../polysia/storage_schema.py). Host replacement requires protected access recovery, the matching trusted release and an independent archive. See [authorized same-origin backup](../README.md#download-and-recover-a-workspace-backup). Application updates and actual venue reconciliation have separate acceptance criteria.

## Apply an operator-staged application update

For compatible updates with product data, use the staged update on a supported installation. Qualify the exact target application image on isolated representative fixtures. Place its trusted Git archive under `/opt/<project>/releases/<revision>`. The installation uses an archive build and a matching `current` symlink. The private loopback API can request one operator-staged release.

Substitute the installation’s project and loopback port below. Run `enable` once from the reviewed operator checkout on a healthy workspace. It checks the selected release and copies `ops.py`, `workspace.py` and `release_update.py` into the root-controlled agent directory. Verify their hashes against the reviewed files and check the service’s executable path before staging. The web application receives read-only release status and a separate request volume. It has no access to the Docker socket.

Verify the installed agent and use that copy for each subsequent command, even after an application update. Finish outstanding requests with their matching agent and operator tools. Replacing the installed agent requires separate operator authorization. Never transfer an in-flight approval.

```sh
python3 tools/release_update.py --project polysia-dev --port 18765 enable
agent=/opt/polysia-dev/maintenance/agent/release_update.py
python3 "$agent" --project polysia-dev --port 18765 stage "$TARGET_REVISION" "$TESTED_IMAGE_ID"
```

Read the exact staged target with `GET /api/release-status` and request that release through the authorized same-origin `POST /api/release-request` described in the [Operations contract](../contracts/polysia.openapi.json). The host persists the request. Systemd watches for new requests and also rechecks persisted work every 30 seconds if a filesystem notification is missed. Read release status again for progress and before retrying a request with an uncertain result. The application briefly disconnects during replacement. A completed update checks that both services use the staged image, that HTTP/SQL readiness succeeds, and that the running application reports the expected commit.

The operator must resolve any disagreement between an accepted request and the displayed offer. Repairing a missing or inconsistent unaccepted offer assigns a fresh ID. Refresh and verify the target before requesting it. An update hold blocks ordinary installation and startup. Use the installed agent to inspect and recover the operation. The host reconciles the previous completed request under the admission lock before staging another offer. Unrelated requests and holds block staging. An existing host agent requires separate qualification and installation.

Before applying, pause monitoring and reconcile pending work. The host controller supports compatible application updates. Accepted requests keep their identity on retry, and the update hold fences writes until the result is verified. If a previous request remains and its public ID or target conflicts with the host record, retain the request and reconcile both records before staging or retrying. For a failed or interrupted update, inspect the recorded phase and readiness, resolve the reported blocker and retry the same release through the operator path.

```sh
python3 "$agent" --project polysia-dev --port 18765 status
python3 "$agent" --project polysia-dev --port 18765 retry
```

If the compatible target cannot start, the operator can use `python3 "$agent" --project polysia-dev --port 18765 rollback` to return to the previously verified application when the current product data remains compatible. Keep both archives, the original database release directory, qualified images, network and volumes intact. Changed storage can block publication of a failure notice. Inspect host status and preserve the hold until the original identities and accepted request are reconciled. Recovery must preserve work committed after an update. Reconcile any external financial obligations against their source before resuming activity. Release requests are host-specific and are excluded from workspace backups.

## Retire verified resources

Run this procedure on one explicitly authorized installation at a time. Keep the current owner backup, its independently stored receipt, the installed agent and every release or image needed for recovery. Stop if the scope, recovery proof or identity of an object is uncertain.

1. Record the approved project, absolute paths and immutable IDs outside the checkout. Read the installed agent's status and the public release status. Include the current link, both sides of the last job (even a terminal job), request directories, notices, holds and pending writes. Resolve outstanding work first.
2. Use the same lock order as the installed agent. Hold the installation lock, the matching workspace claim and the offer lock while checking and retiring update resources. A separate disposable restore needs its own project claim. Use the installed operator modules in one process. A prior status command releases its locks and cannot authorize later removal.
3. Under those locks inspect all running and stopped containers, their Compose labels, image IDs, volume identities, network peers and bind sources. Use `docker ps -aq --no-trunc`, `docker inspect` and `docker image inspect`. Check every alias. The DB may still mount `deploy/001-owner.sql` from the original release. The companion may use another checkout. Preserve both, any legitimate stopped clone and anything referenced by other projects.
4. For each authorized candidate verify the original acquisition record, owner and resolved location again immediately before removal. Refuse links, changed IDs, unrecognized files and active writers. For an unused project-qualified tag, verify the expected image ID still has a separate recovery reference and remove only the named alias with `docker image rm "$ALIAS"`. Remove only individually verified temporary files or retired display wheels inside their private directory. Remove an empty directory with `rmdir`. Keep a checkout, clone or companion with any remaining consumer. Use the [isolated recovery drill](../tools/tests/recovery.py) for its own acquired resources only.
5. Inventory again after interruption and after completion. The second pass must remove nothing. Compare surviving IDs, bindings, disk usage and shared layers. Verify the next update and a restore to a separate paused destination. Record what remains protected and why. Never use global pruning, forced image deletion or age as evidence of ownership.

## Reconstruct disposable deployments

Verify the target host, administrative and reprovisioning access, and which environment and active writers are in scope. Protect unrelated services and any external obligations. Install the accepted archive from the [development release instructions](../README.md#run-the-development-release) with a fresh project database. Verify the image and revision for the app and worker, healthy schema and Shadow with Live disabled. Exercise the installed readiness and operator paths and verify backup/restore or update behavior separately using representative fixtures when those product paths change.

## System Monitoring

Before repairing or stopping monitoring, check that its containers still belong to the same project and compatible installation. A mismatch stops the operation before credentials or dashboards change. Inspect the original checkout and project selection before retrying.

Quick Install provisions Grafana and read-only sources. Sign in as `operator` on the reported loopback port using the indicated private file. The default SSH launcher forwards both ports. For custom installations use separate `-L` arguments. Launch, status, backup, restore and the privileged updater work independently of Grafana.

Monitor containers and data belong to the separate `<project>-monitor` Compose project. The only connection to the product network is its OTLP receiver. Only three named Linux counters are mounted from the host. The monitor has no PostgreSQL socket, trading data, Docker socket or mount of the project's update state. Grafana's data sources query only diagnostic services. Its administrative credential stays outside the release. Preserve the private operator state directory in protected storage for recovery. Never include sign-in material in command arguments, screenshots, receipts or exports.

Check collection age, operations, latency and scrape health for the selected installation and interval. Missing polls may mean idle subscriptions. Use the journal for eligibility, obligations, execution and settlement. During monitoring outages use product status. Same-host monitoring cannot detect total host loss. Follow independent workspace recovery with the trusted release.

From the trusted installation, run `python3 tools/ops.py monitoring stop` to stop verified monitoring containers and clear the provisioning marker after successful shutdown. Containers, volumes and the workspace remain in place. Network cleanup is separate. Restart with `python3 tools/ops.py monitoring start` on the same project and ports. Verify dashboard and data source through host loopback. Follow the [collection checks](operations/monitoring.md) for both services before declaring telemetry recovered. Keep required release evidence (query, window, result, release and investigation) outside short-lived stores.

For investigations follow [scoped agent access](operations/monitoring.md#scoped-agent-access). Use only the listed read routes. Revoke temporary credentials when finished.
