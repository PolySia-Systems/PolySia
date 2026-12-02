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
