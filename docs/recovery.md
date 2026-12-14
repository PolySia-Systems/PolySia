# Back up and recover the Shadow workspace

Run these commands from the trusted release on the supported Linux Docker Compose host. Product recovery uses an owner-created backup of supported workspace data. For disposable development or QA, create a fresh database from the current release and recreate only needed fixtures.

## Match the release before recovery

New workspaces use PostgreSQL 19. The server and dump client come from the same pinned image. Schema revision 6, backup format v1 and server major are independent checks. Current archives identify PostgreSQL 19 in their first line. The older v1 header lacks a server major. For a known 18 backup use its original trusted 18 release, tools, receipt and independent destination. Stop if provenance is unknown.

Never attach an old database or socket volume to another major, edit an archive header, or stage a database switch as an application update. A Git revert cannot restore the database. Keep the original release and storage available for recovery. Use a distinct project and free ports for new installations. If setup encounters resources of uncertain ownership, verify the original project, release, mounts and writers before proceeding.

## Create and keep a recoverable copy

```sh
umask 077
mkdir -p -m 700 "$HOME/polysia-backups"
python3 tools/maintenance.py backup "$HOME/polysia-backups/workspace-001.dump" --project polysia-dev
```

The command writes a new owner-only file and prints one JSON receipt with its SHA-256, byte count and source project. Keep the receipt and matching application revision in protected owner records. The format is a PostgreSQL plain SQL logical dump under a versioned header. Transfer product backups over protected SSH to owner-controlled encrypted storage independent of the host and verify the copied file against the original receipt.

The snapshot includes workspace settings, selections, strategy drafts, watched wallets, Shadow run state, intents, results, observations, journal, shared accounts and database sequences. It excludes OS accounts, SSH keys, Docker configuration, provider credentials and PostgreSQL roles. Treat the archive as sensitive, including names and associated public wallet addresses. The command accepts the supported schema and Shadow mode, requires an archive smaller than 256 MiB and refuses to replace an existing filename.

A verified snapshot of 224 MiB or more includes a capacity warning in the backup API header and on the backup command's stderr. The reported bytes measure remaining room in the archive format. Host free space, write rate and time until intervention need separate measurement. The 32 MiB margin accommodates two increments like the measured 24,000-observation and journal fixture. A different payload or faster growth can consume that room sooner. Keep the receipt and verified copy, restore it in a separate project, and review projected growth before adding runs.

## Restore into an independent installation

Recover owner SSH access and the matching trusted checkout separately. Use a supported Linux host with Docker Compose. Copy your archive into an owner-only directory outside the checkout and give the file mode 600. Recover the original digest from your protected receipt. Use only a trusted archive you created. A digest checks integrity, while the origin of the receipt establishes trust.

```sh
python3 tools/maintenance.py restore "$HOME/polysia-backups/workspace-001.dump" --sha256 "$ORIGINAL_SHA256"
```

Save the generated `project` from the receipt. Recovery creates its own database and socket volumes, restores as the unprivileged database owner, and commits the run interlocks with the data. Each independent restore rotates the workspace UUID in that same transaction. Read fresh versions for every control on each run or shared account. A version from another restore of the same archive cannot authorize a change. Every restored run gets a `restored_paused` journal entry, paused entries, a data gap, a new generation and no supervisor or poll token. Pending intents, reservations, lots, cash, receivables and results remain inspectable. Only PostgreSQL starts. Restore has no input for an existing target project.

```sh
export POLYSIA_PROJECT="$RESTORED_PROJECT"
export POLYSIA_PORT=18778  # choose a free loopback port on this host
python3 tools/ops.py setup
python3 tools/ops.py shadow list
python3 tools/ops.py shadow export "$RESTORED_RUN_UUID"
python3 tools/ops.py start
python3 tools/ops.py status --json
```

Inspect the selections and drafts using the [private loopback API](architecture.md#workspace-api-contracts) through the protected tunnel. Compare run IDs, reported cash, reserved amounts and journal against owner records at the snapshot time. Any activity after the snapshot remains outside the archive. Reconcile outstanding obligations and review current data coverage before explicitly resuming a Shadow run. The owner must explicitly re-establish any supervision. This release has no funded authority or credential recovery through the archive.

On a checksum error, retrieve the verified copy. A rejected import rolls back and the CLI removes its generated target. If a host interruption leaves a generated target visible, verify its project identity, keep it stopped and retry in a new project from the verified copy.

The operator commands cover logical recovery for the supported stored schema. Compare the archive schema against the [current storage identity](../polysia/storage_schema.py). Recover protected data with its matching trusted release. Reconstruct verified disposable state directly from the current schema. A host replacement also requires protected access recovery, the application release and the independent archive. The owner can request the private loopback backup API with an authorized same-origin POST and an empty body. Application updates and reconciliation of actual venue obligations have separate acceptance criteria.

## Apply an operator-staged application update

For compatible updates with product data, use the staged update on a supported installation. Qualify the exact target application image on isolated representative fixtures. Place its trusted Git archive under `/opt/<project>/releases/<revision>`. The installation uses an archive build and a matching `current` symlink. The private loopback API can request one operator-staged release.

Substitute the installation’s project and loopback port below. Run `enable` once from the reviewed operator checkout on a healthy workspace. It checks the selected release and copies `ops.py`, `workspace.py` and `release_update.py` into the root-controlled agent directory. Verify their hashes against the reviewed files and check the service’s executable path before staging. The web application receives read-only release status and a separate request volume. It has no access to the Docker socket.

Use the installed agent for every subsequent command, even when the product has moved to a different release. An application update leaves the host agent in place. If the agent predates storage identity checks, finish any outstanding request with its matching operator tools. A change to the installed agent requires a separately authorized operator installation. Never transfer an in-flight approval to a different agent.

```sh
python3 tools/release_update.py --project polysia-dev --port 18765 enable
agent=/opt/polysia-dev/maintenance/agent/release_update.py
python3 "$agent" --project polysia-dev --port 18765 stage "$TARGET_REVISION" "$TESTED_IMAGE_ID"
```

Read the exact staged target with `GET /api/release-status` and request that release through the authorized same-origin `POST /api/release-request` described in the [Operations contract](../contracts/polysia.openapi.json). The host persists the request. Systemd watches for new requests and also rechecks persisted work every 30 seconds if a filesystem notification is missed. Read release status again for progress and before retrying a request with an uncertain result. The application briefly disconnects during replacement. A completed update checks that both services use the staged image, that HTTP/SQL readiness succeeds, and that the running application reports the expected commit.

Before applying, pause monitoring and reconcile pending work. The host controller supports compatible application updates. Accepted requests keep their identity on retry, and the update hold fences writes until the result is verified. For a failed or interrupted update, inspect the recorded phase and readiness, resolve the reported blocker and retry the same release through the operator path.

```sh
python3 "$agent" --project polysia-dev --port 18765 status
python3 "$agent" --project polysia-dev --port 18765 retry
```

If the compatible target cannot start, the operator can use `python3 "$agent" --project polysia-dev --port 18765 rollback` to return to the previously verified application when the current product data remains compatible. Keep both archives, the original database release directory, qualified images, network and volumes intact. Changed storage can block publication of a failure notice. Inspect host status and preserve the hold until the original identities and accepted request are reconciled. Recovery must preserve work committed after an update. Reconcile any external financial obligations against their source before resuming activity. Release requests are host-specific and are excluded from workspace backups.

## Reconstruct disposable deployments

Verify the target host, administrative and reprovisioning access, and which environment and active writers are in scope. Protect unrelated services and any external obligations. Install the accepted archive from the [development release instructions](../README.md#run-the-development-release) with a fresh project database. Verify the image and revision for the app and worker, healthy schema and Shadow with Live disabled. Exercise the installed readiness and operator paths and verify backup/restore or update behavior separately using representative fixtures when those product paths change.

## System Monitoring

Quick Install provisions Grafana and its read-only data sources alongside the product. Use the loopback Grafana port reported by Quick Install and sign in as `operator` using the private file it identifies. The default SSH launcher forwards both loopback ports. With a custom installation, forward its workspace port and monitoring port using separate `-L` arguments. The ordinary launch, read-only status, database backup, restore and privileged updater work independently of Grafana.

Monitor containers and data belong to the separate `<project>-monitor` Compose project. The only connection to the product network is its OTLP receiver. Only three named Linux counters are mounted from the host. The monitor has no PostgreSQL socket, trading data, Docker socket or mount of the project's update state. Grafana's data sources query only diagnostic services. Its administrative credential stays outside the release. Preserve the private operator state directory in protected storage for recovery. Never include sign-in material in command arguments, screenshots, receipts or exports.

Open the dashboard to see process collection age, recorded operations, latency and backend scrape health. A sample is scoped to the current monitoring installation and interval. A missing worker poll can reflect an idle subscription set. Consult the saved run's journal for eligibility, obligations, actual execution or settlement. The built-in status route reports product readiness during a monitoring outage. For loss of the host, use the independent workspace recovery procedure and the trusted release. Monitoring on the same host cannot report total host loss.

To remove only the optional monitoring processes and network attachments, run `python3 tools/ops.py monitoring stop` from the trusted installation. It preserves the monitoring volumes and workspace. To restore it, run `python3 tools/ops.py monitoring start` with the same project and ports. The dashboard and local data source are verified through the host loopback route. Monitor data is short-lived. Keep the saved diagnostic query, window, result, release and investigation outside those stores when it is needed as release evidence.

For agent investigation, use the official Grafana MCP release with its stdio transport, `--disable-write --enabled-tools search,prometheus --usage-stats disabled` and a short-lived Grafana Viewer service account in the local diagnostic organization. Supply its token through a protected process environment. Read the bounded time range with RFC3339 or relative values, e.g. `now-2m` to `now`. Discover the current tools, search the overview and query `polysia_runtime_collecting_ratio` on `local-metrics`. Cite the interval, service, source revision and missing observations. Revoke temporary credentials when the investigation ends. The read gateway accepts only the listed operational query routes.
