# Back up and recover the Shadow workspace

Run these commands from the installed release on the supported Linux Docker Compose host. The owner needs access to the project and Docker. Use the same checkout and PostgreSQL 18 release when recovering. The website can be offline. The source database must be running and migrated with the integrated discovery and Shadow schema.

## Create and keep a recoverable copy

```sh
umask 077
mkdir -p -m 700 "$HOME/polysia-backups"
python3 tools/maintenance.py backup "$HOME/polysia-backups/workspace-001.dump" --project polysia-dev
```

The command writes a new owner-only file and prints one JSON receipt with its SHA-256, byte count and source project. Keep the receipt and matching application revision in protected owner records. The format is a PostgreSQL plain SQL logical dump under a versioned header. The dump is private plaintext. Transfer it over your existing protected SSH connection to owner-controlled encrypted storage independent of the host. Verify the copied file against the original receipt. Keep at least one independently verified generation through upgrades or host replacement. Delete superseded copies according to your retention needs.

The snapshot includes workspace settings, watched wallet addresses and private labels when present, selections, drafts, their revisions, Shadow configuration, run state, intents, results, observations, journal, database sequences and foundation probes. It excludes PostgreSQL roles, OS accounts, SSH keys, Docker configuration, provider credentials and credentials kept outside these tables. Treat the archive as sensitive, including names and associated public wallet addresses. The command accepts the supported schema and Shadow mode, caps the file at 256 MiB, and refuses to replace an existing filename. It uses PostgreSQL's consistent database snapshot while the original service stays available.

### Recover a Windows-protected laptop copy

If an operator stored the archive using Windows DPAPI CurrentUser, keep the accompanying receipt. Sign in to the same Windows account with its DPAPI keys available. In PowerShell, set `$encryptedArchive` to the private .dpapi file and `$receiptPath` to its JSON receipt. The following writes a new archive beside the encrypted file in its existing owner-restricted directory. Transfer the verified archive over SSH to an owner-only restore directory on the replacement host.

```powershell
$receipt = Get-Content -Raw -LiteralPath $receiptPath | ConvertFrom-Json
$plain = [Security.Cryptography.ProtectedData]::Unprotect(
    [IO.File]::ReadAllBytes($encryptedArchive), $null,
    [Security.Cryptography.DataProtectionScope]::CurrentUser)
try {
    $actual = [Convert]::ToHexString([Security.Cryptography.SHA256]::HashData($plain))
    if ($actual -ne $receipt.sha256) { throw 'Archive digest mismatch.' }
    $archive = [IO.Path]::ChangeExtension($encryptedArchive, '.dump')
    $file = [IO.File]::Open($archive, [IO.FileMode]::CreateNew, [IO.FileAccess]::Write, [IO.FileShare]::None)
    try { $file.Write($plain) } finally { $file.Dispose() }
} finally { [Array]::Clear($plain) }
```

## Restore into an independent installation

Recover owner SSH access and the matching trusted checkout separately. Install Docker Compose as described in the README. Copy your archive into an owner-only directory outside the checkout and give the file mode 600. Recover the original digest from your protected receipt. Use only a trusted archive you created. A digest checks integrity, while the origin of the receipt establishes trust.

```sh
python3 tools/maintenance.py restore "$HOME/polysia-backups/workspace-001.dump" --sha256 "$ORIGINAL_SHA256"
```

Save the generated `project` from the receipt. Recovery creates its own database and socket volumes, restores as the unprivileged database owner, and commits the run interlocks with the data. Every restored run gets a `restored_paused` journal entry, paused entries, a data gap, a new generation and no supervisor or poll token. Pending intents, reservations, lots, cash, receivables and results remain inspectable. Only PostgreSQL starts. Restore has no input for an existing target project.

```sh
export POLYSIA_PROJECT="$RESTORED_PROJECT"
export POLYSIA_PORT=18778  # choose a free loopback port on this host
python3 tools/ops.py setup
python3 tools/ops.py shadow list
python3 tools/ops.py shadow export "$RESTORED_RUN_UUID"
python3 tools/ops.py start
python3 tools/ops.py status --json
```

Inspect the selections and drafts through the protected tunnel described in the README. Compare run IDs, reported cash, reserved amounts and journal against owner records at the snapshot time. Any activity after the snapshot remains outside the archive. Reconcile outstanding obligations and review current data coverage before explicitly resuming a Shadow run. The owner must explicitly re-establish any supervision. This release has no funded authority or credential recovery through the archive.

A checksum error leaves existing services intact. Retrieve another verified copy and retry. A rejected import rolls back and the CLI removes its generated target. If the host loses power, use the generated project printed on stderr to inspect any interrupted target. Leave it stopped and retry into a new project from the verified copy. Inspect an interrupted backup's private staging file and remove it only once another completed generation is verified. Recovery creates separate volumes, so previous installations and the original archive remain available throughout.

The operator commands cover logical recovery for the supported stored schema. A host replacement also requires protected access recovery, the application release and the independent archive. The owner can download a compatible archive from Operations. Application updates and reconciliation of actual venue obligations have separate acceptance criteria.

## Apply an operator-staged application update

The Linux host operator qualifies a release on Helsinki, retains a private verified backup and selects the full Git archive revision plus the exact tested Docker image ID. Place the matching trusted Git archive under `/opt/<project>/releases/<revision>`. The installation must already run an archive build supporting the update controls, with a matching `current` symlink. The owner screen can request one staged release. It accepts no code, image reference or URL from the browser.

On the designated installation, substitute its actual project and loopback port below. Install the root-controlled host service once, then stage the qualified image. The service uses the local Docker installation. The web application receives read-only release status and a separate request volume. It has no access to the Docker socket. Run the initial setup from the reviewed operator checkout. A later host-agent replacement requires an explicit operator installation.

```sh
python3 tools/release_update.py --project polysia-dev --port 18765 enable
python3 tools/release_update.py --project polysia-dev --port 18765 stage "$TARGET_REVISION" "$TESTED_IMAGE_ID"
```

In **Operations → Software update**, verify the target and select **Install staged release**. The host persists the request. Systemd watches for new requests and also rechecks persisted work every 30 seconds if a filesystem notification is missed. Reopening Operations shows its progress. The application briefly disconnects during replacement. A completed update checks that both services use the staged image, that HTTP/SQL readiness succeeds, and that the running application reports the expected commit.

The host controller supports compatible application-only changes. Commands verify local image identity and the release source marker; the host operator establishes trust from the reviewed build receipt. The [host-only same-schema procedure](operator-same-schema.md) covers one explicitly qualified pair whose guarded public-read module changed. Other guarded changes require separate qualification. Pause monitoring and reconcile pending simulated actions before updating. Keep the Postgres database and its volumes in place. One outstanding offer is allowed per installation. The operator can withdraw it with `withdraw` until the owner accepts. Accepted requests keep their identity through recovery. During replacement, normal workspace and CLI transactions defer. Health status remains readable. A persisted hold keeps application writes disabled across a host controller interruption. A repeated request reuses the same ID. A failed trial stays recorded. Inspect `systemctl status <project>-update.service` and the specific installation's runtime, resolve the reported blocker and retry the same release through the operator path.

```sh
python3 tools/release_update.py --project polysia-dev --port 18765 status
python3 tools/release_update.py --project polysia-dev --port 18765 retry
```

When the target fails to start or verify, use `python3 tools/release_update.py --project polysia-dev --port 18765 rollback` on the host. This reuses the saved previous image ID and deployment configuration, rechecks pending work, verifies both running services and republishes their original revision. A second offer can be staged after successful rollback. The previous image remains tagged locally. Recovery after an incompatible schema or an external financial effect requires separate reconciliation. Archive import is an explicit recovery operation. Release offers and update requests are host-specific and are excluded from workspace backups. [Docker Compose update options](https://docs.docker.com/reference/cli/docker/compose/up/) · [systemd path activation](https://www.freedesktop.org/software/systemd/man/latest/systemd.path.html)

### Rehearse and install the Section 8 schema migration

Use the audited host SSH login for the authorized installation. The previous application revision is `f018c28e1fb04c4d89899d9c7f8cc236c6c38edc` with schema 1. Stage the reviewed target Git archive in its release directory and retain its exact locally qualified image. Confirm the project, loopback port, archive digest and intended operator against the installation record. Independent release approval and the owner's cutover route remain prerequisites to applying a certificate.

Complete any existing update and inspect obligations. Pause active subscriptions and reconcile pending work and reservations through the existing controls. The upgrade retains paused settings, open exposure, receipts and financial history in the original database volume. Keep the prior image, source and a fresh private schema-1 archive with its independent receipt. Run the following inside the target archive using the verified values for this installation.

```sh
cd "/opt/$PROJECT/releases/$TARGET"
python3 tools/schema_upgrade.py --project "$PROJECT" --port "$PORT" certify "$ARCHIVE" \
    --sha256 "$ARCHIVE_SHA256" --target "$TARGET" --image "$TESTED_IMAGE_ID"
python3 tools/schema_upgrade.py --project "$PROJECT" --port "$PORT" apply
python3 tools/schema_upgrade.py --project "$PROJECT" --port "$PORT" status
```

Certification compares the original volume and complete source snapshot with the protected backup, restores into a generated network-isolated installation, and boots both releases there. It checks the complete target catalog, table data, sequence state and worker cycle. Finish extra one-off CLI sessions that share this installation’s PostgreSQL socket before applying the migration. The controller checks again before publication, including after an interrupted finalization. During cutover the web and CLI write interlock remains held across interruption. The certificate binds the database, artifacts, installation and audited login. If a rehearsal is interrupted, repeat certification or use `reap` to remove its tracked disposable clone.

After interruption, use `status` then repeat `apply` from the same archive and login. The command checks which schema actually committed. Before migration commits, `cancel` returns the installation to the prior application on the existing volume. Schema 2 requires forward recovery. Preserve the current volume, resume the qualified image, and keep subsequent valid writes. For host loss, recover the newest verified schema-2 archive into a fresh fenced project using the restore command above, then reconcile any more recent activity with the surviving installation before cutover. A changed business fingerprint or unknown catalog requires operator reconciliation while the hold remains. After successful installation verify the service identities, operator view and obligations, then take and restore-test a fresh private backup covering newer writes.
