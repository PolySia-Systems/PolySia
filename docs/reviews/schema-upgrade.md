# Section 8 schema upgrade rehearsal

Section 8 revision 2 H24 and the isolated portion of J30. Executor observation on the designated Helsinki server, December 3, 2026 UTC. Candidate `ad8e87011b03d3959c91dbe96502f2af31c9cfdb` on base `3105525e780bc4be169045e735a24dc7310ffa67`. The independent qualification of its successor is recorded below.

The retained installation `polysia-s8-upgrade-qa` on loopback 19951 ran schema 1 with a paused, unsubscribed synthetic run holding ten shares with USD 4.040000 cost basis, USD 15.960000 cash, USD 0.040000 fees and zero reservation. The source archive was 15,467 bytes. The earlier real owner-copy rehearsal at `7c5fa81` and its separate evidence of fenced shared-account recovery remain recorded in project state. The upgrade harness checks equality across every data table except the migration ledger and includes sequence state in that fingerprint.

| Artifact | SHA |
| --- | --- |
| Source revision | `f018c28e1fb04c4d89899d9c7f8cc236c6c38edc` |
| Source image | `sha256:9413ae7b17dd95bbd9a70fc3109a80417bca539d63af1cc2151bf9526e0c9ddb` |
| Tested candidate image | `sha256:d75e4257d263de62ce0e8b4c268f70697b651c54aad884fedd62b5ac591544fb` |
| Source backup | `46ce66735affa82b1bba1e6024cdc47b5bb892aec8d3db8b966a583bb0ea2ef7` |
| Complete source database | `6bc9b56c86da8db2f4949d42676c5eeffcd8a2f5a6650462f3e4f0c97bfd3420` |
| Source schema | `bcc398ef7b396a14feef3a00746fbdaeb7b4e1fce1621f0462262f54d128e1a6` |
| Rehearsed and installed target schema | `8be862be1c56d325f88a99e418cdf1203be6e09072afca6f125bd85580ab4cf8` |

## Commands

The laptop exported the immutable candidate with `git archive --format=tar --output=<archive> ad8e87011b03d3959c91dbe96502f2af31c9cfdb` and copied it over SSH into the dedicated QA installation. Both releases retained their exported Git revision markers. The host ran Ubuntu 26.04.1 LTS x86_64, Docker Compose v5.8.0, PostgreSQL 18.7, CPython 3.14.10 and NautilusTrader 2.0.0rc10. The kernel audit login was root. A root login establishes host operator identity. The coordinator retains the owner's release authority.

```sh
export PROJECT=polysia-s8-upgrade-qa PORT=19951
export TARGET=ad8e87011b03d3959c91dbe96502f2af31c9cfdb
export ARCHIVE=/opt/polysia-s8-upgrade-qa/qa-proof/schema-1.sql
export ARCHIVE_SHA256=46ce66735affa82b1bba1e6024cdc47b5bb892aec8d3db8b966a583bb0ea2ef7
cd "/opt/$PROJECT/releases/$TARGET"
docker build --quiet -t "$PROJECT-qualified:$TARGET" .
export TESTED_IMAGE_ID=$(docker image inspect --format '{{.Id}}' "$PROJECT-qualified:$TARGET")
python3 tools/schema_upgrade.py --project "$PROJECT" --port "$PORT" certify "$ARCHIVE" \
    --sha256 "$ARCHIVE_SHA256" --target "$TARGET" --image "$TESTED_IMAGE_ID"
python3 tools/schema_upgrade.py --project "$PROJECT" --port "$PORT" status
python3 -u tests/schema_upgrade_cutover.py --project "$PROJECT" --port "$PORT"
POLYSIA_PROJECT="$PROJECT" POLYSIA_PORT="$PORT" python3 tools/ops.py status --json
docker logs --tail 2 polysia-s8-upgrade-qa-shadow-worker-1
```

The test requires its own prepared schema-1 installation and backup with at least one Shadow run. Use a fresh project for a new independent test. The retained installation is now on schema 2 with a later valid write.

## Observations

- Certification restored the matching source backup, booted both immutable app/worker pairs offline and persisted certificate `8ce5e40bef8d45d695bd2f0e92a1532b`. The SSH client disconnected near the end of certification. A new SSH session read its durable certified result before proceeding.
- The harness forced process exit 47 after switching the current release link and before publishing success. While the hold was set, the ordinary CLI write failed and the worker logged `{"deferred": "workspace update in progress", "polls": []}`. HTTP status identified the exact target in Shadow with schema 2.
- Attempted cancellation refused the old release. Repeating apply completed on the original database system, volume and container. The full pre-migration business-data and sequence digest matched. Both installed services had the exact candidate image.
- A new policy-v3 draft committed through the normal application storage functions. Repeated apply and refused cancellation retained it. A fresh archive restored to a generated project with the new draft at revision 1, policy 3, and a paused unsubscribed run. Actual offline app and worker started successfully on this restored schema. The original qualification clone and this later clone had no remaining Docker volumes. The QA installation and both private backups remain available for independent inspection.
- Ordinary operator status returned `ready=true`, `schema=2`, `mode=shadow`, `live_enabled=false` and the candidate revision. Worker logs returned `{"in_flight": 0, "polls": [], "subscriptions": 0}`.

The private host output is in `/opt/polysia-s8-upgrade-qa/qa-proof/operator-cutover.log`. Its terminal record follows.

```json
{"archive_sha256": "46ce66735affa82b1bba1e6024cdc47b5bb892aec8d3db8b966a583bb0ea2ef7", "fenced_write": true, "image": "sha256:d75e4257d263de62ce0e8b4c268f70697b651c54aad884fedd62b5ac591544fb", "interrupted_exit": 47, "new_archive_sha256": "38cf160341190757af7b719218f5d3172b8a040bbd4a0a82bea9c5e855c1075d", "new_records": "eb4342398c39e5f94905b250269087a780ee13eaae97f5d931658b2738d3d690", "phase": "verified", "preserved_records": "fc190c271c0572c1475be20f772e50f477e8f19b44223fb349a9617b8806fa4c", "recovered_policy_version": 3, "restored_paused": true, "schema": "1,2", "source": "f018c28e1fb04c4d89899d9c7f8cc236c6c38edc", "target": "ad8e87011b03d3959c91dbe96502f2af31c9cfdb", "unchanged_volume": true}
```

This executor trial did not cover return before schema 2 commits or alternate interruption points. A12/A17 and J30 owner delivery require independent disposition, protected integration, requalification of the exact resulting image and an authorized operator cutover using the actual owner backup and obligations. The owner workspace remained on its separately recorded release throughout this test.

## Independent rehearsal on 4252ff5

The reviewer ran the actual Linux operator entry points on Helsinki in `polysia-s8-upgrade-qa-rev`. The source was the installed schema-1 release `f018c28`. The target was `4252ff5640848614d414ef0130b818c9792b90f9`, image `sha256:b25a312c08cbb421feec59b18e7a7ddef5a7fc8e6f87cb0b3b4fc96c1ae36e0a`. The independent checks below passed on that pair.

- A forced interruption before migration committed allowed cancellation. The original two services restarted on their original volume with the same business data. A separately launched old CLI worker on the workspace socket then blocked a new apply before the schema changed.
- After migration committed, a forced interruption retained the write hold. Cancellation was refused, including during final publication. A second unqualified CLI client blocked publication until Compose finished removing it. Reapplying the same certificate verified the target on both services, with the original physical database and business fingerprint intact.
- A policy-3 draft written after migration survived a refused rollback, repeat apply and backup. Two independent fresh databases restored the archive with SHA-256 `46b3cbcf463b0fb085dcfcb75ae71c9836f997c0ac7363cc60a77e3da8c7c3f2`. The restored app rejected the obsolete executable. The qualified app and worker started offline. The separate database-only restore preserved the draft and ten business tables with expected restore interlocks. The run retained 10.00 shares, 4.040000 USD cost, 15.960000 USD cash, 0.040000 USD fees and zero reservation. Generation advanced from zero to one and supervision was off.
- Both generated restores were removed after inspection. The coordinator subsequently stopped the two isolated upgrade QA installations after confirming idle databases and zero supervised or pending operations. Their database volumes, images, archives and raw proof remain available through the actual owner cutover. Private evidence is indexed in `proof/exact4252ff5/final.log` and `depth.log` under the independent QA installation.

The final installation needs certification against its own current backup, the exact integrated image and the audited operator entry point.
