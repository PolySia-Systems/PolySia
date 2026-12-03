# Host-only same-schema cutover

The forward operator supports `329d34db31ea916c139299f61ad3e2f579698781` to `b7506964e9e8bff34bb83a6f8b54883a5b82132f` for public wallet paging and the workspace migration. The controller checks both exact public wallet module hashes and every other protected file. Preserve the previous closed receipt before certification. See the [earlier installation procedure](https://github.com/PolySia-Systems/PolySia/blob/481327d022336568d1c3bb23ac371323ddab60ce/docs/operator-same-schema.md) for its original pair.

Before certification, finish any pending update, pause Shadow supervision, and reconcile pending work and reservations. Keep the existing source and target source archives and both exact qualified Docker image IDs. Store a normal workspace backup and its original SHA-256 receipt in a root-owned private directory. The dedicated rehearsal requires enough local space for a restored database and its bounded temporary dumps. Its isolated services receive only a clone socket and private temporary mounts.

```sh
python3 tools/same_schema.py --project "$PROJECT" --port "$PORT" certify \
  "$ARCHIVE" --sha256 "$ARCHIVE_SHA256" --target-image "$TARGET_IMAGE_ID"
python3 tools/same_schema.py --project "$PROJECT" --port "$PORT" status
python3 tools/same_schema.py --project "$PROJECT" --port "$PORT" apply
```

The version-2 certificate binds the host installation and original PG18 cluster, database container, volume mount identity, previous and target image IDs, source revisions, and original archive SHA-256. Certification reproduces the archive from the installed database using its original dump restriction key. A second full dump covers the current source catalog, data and sequence state. The fresh supported restore fences the clone's runs, so it has its own full dump fingerprint. Source and restore must have identical normalized full schema. On this clone the tool boots the previous, target and previous web and worker images, confirms each HTTP readiness receipt, observes a real idle worker cycle and verifies an unchanged full clone dump after each boot. The controller records the generated project before creating it and labels its two rehearsal services. If certification is interrupted, rerun `certify` or run `reap` to remove that attempt's temporary containers and volumes without touching the source.

The host maintenance lock serializes qualification, cutover and recovery with the ordinary controller. During a cutover, a host-only ordinary record prevents a second release offer and has no accepted browser marker. The database, socket and volumes stay installed. The workspace lock protects active normal operations. Its durable hold survives interruptions. The tool stops application and worker services, verifies the source archive, full database fingerprint and absence of work, then starts the chosen exact image and verifies both services, database and current-release symlink. An affected database, identity, release or image mismatch requires investigation.

For interrupted preparation before any service was replaced, use `apply` to retry. If a valid workspace write occurred after certification, the old archive no longer matches. Use `cancel` on the host if the operator preparation was interrupted before the hold took effect. Preserve the write, create a new backup with its own receipt, certify it, then apply. While the job is in `applying`, reissue `apply` to resume or use `rollback` to restore the previous image. A recorded rollback must finish in the rollback direction. If verification and symlink replacement completed before publication, reissuing the command completes publication. The tool keeps the hold when integrity checks fail and never imports the clone over the original database.

```sh
python3 tools/same_schema.py --project "$PROJECT" --port "$PORT" status
python3 tools/same_schema.py --project "$PROJECT" --port "$PORT" cancel
python3 tools/same_schema.py --project "$PROJECT" --port "$PORT" rollback
```

The last two commands correspond to different recovery phases. Only a host operator can choose them. The public Operations screen reports progress and recovery status. Later compatible releases can use the existing ordinary staging workflow.

After a successful terminal upgrade, preserve its receipt and create a fresh backup of the current data. To return to the former application with subsequent records intact, use the [immutable reverse controller and instructions](https://github.com/PolySia-Systems/PolySia/blob/7e8e9329a356098b4f57c4f3b72205638f246c52/docs/operator-same-schema.md), the retained previous image ID, and a new reverse certification. The forward certificate supports rollback only during interrupted application.
