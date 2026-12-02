# Owner workspace backup

Base `75ee56afc4d05c278d60db7254bcf47ccc52b9d3`; executor worktree `codex/owner-backup`. A12 and A17 apply to the bounded owner download and operator recovery journey. The coordinator requested reuse of the PostgreSQL 18 archive format, a same-origin download with bounded privileges, an independent copy and a fresh CLI restore. The owner UI retains the last verified file and its original receipt/time until a replacement succeeds. Full update qualification, replacement-hardware observations, credentials and funded operation are outside the packet. The 30-minute checkpoint/90-minute investigation allowance applies.

## Decisions and authority

The installed CLI previously checked storage through one database command and ran pg_dump in another snapshot. The owner and operator now share `polysia.backup.archive`. A read-only repeatable-read transaction checks the storage inventory and supported Shadow modes, discovers optional watch and joint tables, and exports its snapshot to the exact pg_dump 18.7 child. A nonblocking shared migration lock prevents schema changes through the normal migration route. A second lock admits a single active dump across processes. The operator path runs an ephemeral instance of the installed app image, with the web service stopped if necessary. Restore retains its independent database-only subprocess path and accepts the established archive header.

The client binary and its missing runtime libraries come from the already pinned PostgreSQL image. License notices travel beside these libraries. The application remains UID/GID 65534 and receives only its existing database socket. A separate service, daemon and Docker socket are unnecessary. A temporary unlinked private file is limited by the child process file-size limit; export admits files smaller than 256 MiB. The dump subprocess gets 90 seconds, the transfer 120 seconds and socket writes at most 10 seconds. Only one web transfer occupies the serving slot. SHA-256 covers the full archive including its header. The browser validates the actual body before exposing the new download. It temporarily retains the previous verified Blob while preparing a replacement. A private archive can require temporary memory for digest verification. Browser closure releases the prepared copy; the operator must explicitly save it to an independent device.

## Installed evidence

Runnable code `c85d3aae0cddfc08ac6800399c492b9d133d7ec2`. `90914b3d2cfdf3301f105454fb0feb0d0578ce43` restores the existing CLI progress text. Ubuntu x86_64 Helsinki, CPython 3.14.10, PostgreSQL and pg_dump 18.7, Docker Compose, image `sha256:54928ce138554026c9f7787ffafd04b40e1c6afe6baaa2766d5d50776f04a791`. The QA release tree and raw command logs are at `/opt/polysia-owner-backup-qa/c85d3aae0cddfc08ac6800399c492b9d133d7ec2`. Windows laptop used Codex CLI 0.147.0 and repository-pinned Playwright 1.65.2 with Edge over an SSH loopback tunnel.

```sh
export POLYSIA_PROJECT=polysia-owner-backup-qa POLYSIA_PORT=19868
python3 tools/ops.py setup
docker compose up -d --wait app
docker compose run --rm --no-deps -T -e POLYSIA_BACKUP_TEST_DB=1 -v "$PWD/tests:/app/tests:ro" app python -m unittest discover -s tests -p test_owner_backup.py -v
```

All three installed cases passed in 1.309 seconds. A real PostgreSQL write committed after snapshot export was absent from the archive and the prior row remained present. An unsupported table, a concurrent migration lock and a concurrent backup were rejected. Raw `snapshot-tests.log` SHA-256 `86436cf1684033afeee9ed059e62edbf217f4a559b76c7313af9da0a3ed53b1e`.

In this isolated QA database, the real joint product modules and fixture from `718da68a188b8be6ff04d7b1ad4afdfb97a7c93b` created two saved revisions and an approved pending replay. Use the merged product schema for an integration recheck. The dedicated release command used for the seed was:

```sh
J=/opt/polysia-joint-qa/718da68a188b8be6ff04d7b1ad4afdfb97a7c93b
docker compose run --rm --no-deps -T -v "$J/polysia:/app/polysia:ro" -v "$J/tests:/app/tests:ro" app python -c "from polysia import joint_shadow as j,foundation as f;from tests.test_joint_shadow import JointReplay, START, observation;from uuid import uuid4;f.migrate();r=j.create(uuid4(),JointReplay().drafts(),'4.04',START,[observation()]);print(r,j.advance(r))"
```

The operator visited Operations, prepared a backup and downloaded it using Edge. From `tests/browser`, `npm ci --ignore-scripts --no-audit` and `npm test -- owner-backup.spec.js` ran with `POLYSIA_TEST_URL=http://127.0.0.1:19868`, `POLYSIA_BROWSER_CHANNEL=msedge` and `POLYSIA_OWNER_BACKUP_FILE` set inside the operator's private laptop directory. One case passed in 4.4 seconds. It exercised an interrupted first request, an actual successful HTTP download, independent verification, same-origin rejection, unsupported GET, a failed replacement and a wrong receipt. The previous link, SHA-256 and preparation time remained available. The screenshot at 390-pixel viewport fits the full receipt. Retained laptop artifact `%LOCALAPPDATA%/PolySia/owner-backup-evidence-20261202/backup-retry-mobile.png`, SHA-256 `a8b7d80b25cce1acb322096d973f34b6562f506d418b8b9d552565cc18e7d71c`. The browser rerun followed an expired tunnel on the first attempt. Deliberate disconnection and hash errors in the browser test were injected, while the successful transfer and restore used actual services.

```sh
A=/opt/polysia-owner-backup-qa/private
chmod 600 "$A/owner-transfer.sql"
python3 tools/maintenance.py restore "$A/owner-transfer.sql" --sha256 89b4a95dcb8642266e434e13f0e10df82ade5a0c86edfee598face42a0f8b5ce
docker compose --project-name polysia-r-639ea4a2a01344149b5147df219e41 exec -T -u nobody db psql -X -At -d polysia -c "SELECT id, state->>'restore_hold',state->'pending'->>'reserve_usd',state->>'cash_usd',(SELECT count(*) FROM discovery_drafts) FROM shadow_joint_replays"
docker compose stop app
python3 tools/maintenance.py backup --project polysia-owner-backup-qa "$A/operator-web-offline.sql"
```

SCP returned the actual 14,293-byte laptop download. Restore created a fresh DB-only project; the read returned `2da140c3-ecce-4e2a-9b24-a97638cffcdb|true|2.020000|4.04|2`. The source and restored instances had separate volumes. Only the generated clone was removed. Source QA services are stopped; its volume and synthetic owner-controlled copies remain for review. The operator fallback with the HTTP service stopped produced 14,293 bytes with SHA-256 `665960216446ace8fafda763cd32c02ab8b37716ac2428cdc4ab6ccfdb1e8b1d`. File checksums can differ across pg_dump invocations. Raw evidence includes `restore.json`, `restored-evidence.txt` and `offline.json`. Full machine replacement and maximum-size transfer were not qualified. The coordinator and independent reviewer own release acceptance.
