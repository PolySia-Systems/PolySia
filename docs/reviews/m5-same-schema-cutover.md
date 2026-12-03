# Exact-pair host maintenance rehearsal

A12 and A17 apply to the host-only Shadow cutover from `577b0e73acf8fe65bfd3740bdb1adb5ecb10d3eb` to `f2620f547ddd405823fcec0247e2486d12a6a3c7`. The ordinary operator stage rejected that pair under its existing protected-file check. The new controller runs from a separate immutable checkout. The operator procedure and recovery commands are in the [runbook](../operator-same-schema.md).

**Independent verdict:** ACCEPT for this exact Shadow pair at `a6448ded96d28eda18854d5e387c77d2657544b3`, with identical operator code in `f059ce440b29a71759f57bc88081ddf9da864b0d`. The reviewer used a separate Helsinki installation, `polysia-sameschema-qa-rev` on port 19890. Their full native drill exercised source integrity, interruption, rollback and verified completion. They independently killed certification after the cloned worker started, observed two probe containers, a database container and two volumes, then removed them through the supported idempotent cleanup. They also rejected a separate image with the right embedded revision and a broken default command. The reviewer observed unchanged original database, volume and service identities after both recovery exercises.

The executor deployed controller `f059ce440b29a71759f57bc88081ddf9da864b0d` on Helsinki in `polysia-sameschema-qa-v2`, loopback port 19884. Docker Engine 29.10.1 and Compose 5.8.0 ran PostgreSQL 18.7 and the pinned CPython 3.14.10 Shadow images. The fixture contained one synthetic $20 replay. Qualification used these QA-only commands after installing the exact source and target release trees and enabling the ordinary host agent.

```sh
python3 tools/same_schema.py --project polysia-sameschema-qa-v2 --port 19884 \
  certify "$ARCHIVE" --sha256 "$ARCHIVE_SHA256" --target-image "$TARGET_IMAGE_ID"
python3 tests/same_schema_cutover.py --project polysia-sameschema-qa-v2 --port 19884
```

The first original archive contained 12,754 bytes and matched SHA-256 `fa7e48d5b8f17679bc8eeadcf8c04d629948046003048dcb2c760c3e89d7479a`. The source and restored full schema matched `bcc398ef7b396a14feef3a00746fbdaeb7b4e1fce1621f0462262f54d128e1a6`. The saved source and restored full database fingerprints differed because the supported restore paused the run and journaled that action. Three successful web and worker starts on the clone preserved the post-restore fingerprint, including PostgreSQL sequence values. The test rejected an unarchived standalone sequence and an image of the right revision with a broken default command. It killed certification during a live clone worker startup, reaped the recorded clone twice, confirmed its containers and volumes were gone and verified the original database identity and bytes. A legitimate watch entry submitted during interrupted preparation survived cancellation and replacement certification.

The private synthetic host records are under `/opt/polysia-sameschema-qa-v2/qa-proof/` in `receipt.json`, `certify-v2.json` and `qualified-drill.log`. The test namespace and its archive contain no owner data. Applying the same command to an owner installation requires a certificate issued against that installation's actual archive, original volume and exact images.

## Owner installation

On 2026-12-03 the coordinator certified the actual private backup on Helsinki. The restored catalog matched the source. Its data and sequence fingerprint stayed constant through real application and worker startup on the original image, the target image and the original image again. The owner database stayed on its original volume throughout both installations.

| Installation | Evidence on the running owner workspace |
| --- | --- |
| `577b0e7` → `f2620f5` | Host operator from integrated `481327d022336568d1c3bb23ac371323ddab60ce` completed the exact-pair cutover. App and worker both used `sha256:1164fc4d1734c57c2d19190df58ba6de452db1451aa26cbcf67cd79826b9caf4`. |
| `f2620f5` → `3add5f025c79d55c26c167c7ff1eec2b032b4444` | All seven protected files matched. The ordinary operator staged the qualified image. In Edge, the coordinator clicked **Install staged release** on the installed Operations screen and observed HTTP 200. The terminal receipt, running revision and current symlink agreed. App and worker both used `sha256:48c2bf56a651dfa6e84d7f7263023c7a68f4689c004de849e966de22747bd26d`. |

After each stage the coordinator rechecked the original archive digest, complete logical workspace fingerprint, physical database identity, both service images, Shadow mode and release status. No workspace hold, supervised run, unresolved intent or reservation remained. The fingerprint covers PostgreSQL schema, data and sequence values in the application database. Database role and ACL recovery are outside this check.

The same verified archive was copied over SSH into the existing owner-restricted laptop backup directory and encrypted with Windows DPAPI CurrentUser. The coordinator reopened the encrypted file and verified its decrypted size and digest against the independent host receipt. Both the encrypted file and its companion receipt remain outside Git. Follow the [Windows recovery procedure](../recovery.md#recover-a-windows-protected-laptop-copy) from that Windows user profile.

All 15 selected Edge tests passed in 43.8 seconds on the isolated installation of the final image. They covered Operations, rank review, editor integrity, backup, public wallet overview, navigation, responsive layouts and dependency notices. On the owner installation Edge then loaded React Operations, showed the exact verified build, and navigated to Wallets and Saved workspace. The owner journey used read-only navigation after installation. No private records, identifiers or archive digests are published here.
