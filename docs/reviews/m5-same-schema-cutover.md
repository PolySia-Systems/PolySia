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
