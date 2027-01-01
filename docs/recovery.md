# Back up and recover the Shadow workspace

Use trusted owner-created archives and the supported Linux Docker Compose host. Rebuild only disposable QA/development data from canonical fixtures. No recovery procedure grants public, private or funded authority.

## Match the release before recovery

Schema 15 separates manual instruction IDs from copy occurrences. A copy claim binds the wallet, draft, leader and source action. The database derives the scope from the approved record. A manual claim cannot include a strategy or leader. Storage support alone confers no execution permission.

Transitions from schemas 14 and 15 are offline. Preserve a verified source backup and the matching release first. Stop and fence writers and reconcile open work. On an isolated restored copy with no running app or worker, run the matching candidate's `python -m polysia.initialize --upgrade-from-15` for schema 15 or `--upgrade-from-14` for schema 14 under the database owner. The transaction preserves prior preferences and installs an explicit send hold. A restored installation needs new private access and a new notification enrollment. The transaction refuses an active execution account, unresolved intent or incompatible approval. Verify the resulting schema, held state, receipts and recovery before any cutover. Normal startup refuses older storage. Keep the original unchanged if verification fails. Do not start the old app against migrated storage.

Match original release, recovery tooling, storage identity and archive digest. Verify v1 header, PostgreSQL 19 and schema 16 independently against the [archive contract](../polysia/backup_contract.py), [storage identity](../polysia/storage_schema.py) and [runtime pins](technical-baseline.md); a fresh installation uses the same pinned PostgreSQL image for server and dump. Stop on unknown provenance or mismatch. Qualify major transitions separately.

Never attach an old database/socket volume to another major, edit an archive header, stage a database switch as an application update, or treat a Git revert as a database restore. Keep the matching release and storage. Use a distinct project and free ports; verify ownership, mounts and writers before touching uncertain resources.

Restored searches stay stopped: verify charged reads, dated checks, original picks, attempts and dates in Buyer research without fresh reads. No resume/cap action on restored schedules; retired/expired archives remain absent. New requests need new authority. Drafts retain original save receipts. Restore rotates workspace identity; old reviews and references cannot authorize writes.

## Recover damaged preferences without the browser

Use the protected host console in the verified release directory with the existing Compose project and Live disabled. Compare the project, app image and installation against the private launcher. Keep the original database. For an ordinary change use Settings and its previous revision instead.

```sh
docker compose run --rm --no-deps -T app python -m polysia.api.owner settings-check
```

This reads the singleton even when damage prevents application startup. `valid` means the current preferences passed validation. A `review` names the installation, current and previous revisions and affected keys. Restoration replaces the entire settings record, including the ranking period, with the previous compatible values. It consumes the checkpoint and creates a new revision. It cannot change an order, read limit, saved strategy or send hold.

Check the affected keys and installation before using the returned `review` value in place of `REVIEW`.

```sh
docker compose run --rm --no-deps -T app python -m polysia.api.owner settings-restore REVIEW
docker compose run --rm --no-deps -T app python -m polysia.api.owner settings-check
```

Expect `restored`, then `valid` at the same new revision. After any lost response, run the read-only check before trying another command. Verify the settings in a new private session after normal service recovery. A changed target, release, revision or value invalidates the review. Missing, unsupported or incompatible evidence requires independent recovery. Never reseed a missing settings row.

## Database logs on a fresh installation

App, worker and PostgreSQL use two rotating JSON log files (2 MB each) per service. Use `docker compose logs --tail 100 db` from the matching release/project; protect needed diagnostics before rotation. Compose changes are compatibility-sensitive. Qualify changed configuration in a separate fresh project with verified restore and paused entries; never recreate an active database for log settings.

## Create and keep a recoverable copy

For an installation with provider connections or orders, complete these steps in order before backup.

1. Stop new decisions and verify each execution account is stopped and paused. Keep the original read grant, application and reconciliation worker available. Do not disconnect, remove or replace the connection while any order remains unresolved.
2. Reconcile every order against the original receipts and provider evidence. Verify terminal outcomes, zero reservations, no disputes and no outstanding work across all accounts. An empty page or a missing reply is insufficient. If access expires, reconnect with the same verified owner for receipt checks. Preserve the archived grant. An authenticated order lookup can settle an identified send under the original approval. A missing venue identity, conflicting evidence or incomplete reconciliation requires independent operator resolution. Keep increases stopped. Do not proceed to disconnection or backup.
3. Only after these checks, disconnect each local provider read connection. In a fresh authenticated owner session, check `GET /api/connections` for the intended installation, complete coverage and no outstanding work. Use the exact current operation, session, wallet, revision and lifetime to request `disconnect` at `POST /api/connection`. An expired display after restart can still have an open durable receipt. Verify `revoked`, retained history, unchanged terminal order records and zero reservations in the local ledger before sealing. This closes local access only. Never edit the receipt or suppress a backup refusal.

```sh
umask 077
mkdir -p -m 700 "$HOME/polysia-backups"
python3 tools/maintenance.py backup "$HOME/polysia-backups/workspace-001.dump" --project polysia-dev
```

The producer checks the dump terminator and separately reports bytes and SHA-256. The CLI verifies this receipt before publishing; mismatch/missing report leaves the file unpublished. Check matching tool/image and storage, then retry with a new filename.

The v1 archive is sensitive unencrypted SQL with a versioned header. It includes product settings, selections, drafts, watched wallets, runs, observations, intents/results/journal, shared accounts, sequences and protected permissions/financial obligations; excludes OS accounts, SSH keys, Docker configuration, provider credentials and PostgreSQL roles. Keep archive, release revision and JSON receipt (SHA-256, bytes, source project, installation and cutoff in UTC epoch seconds) in owner-controlled encrypted off-host storage; verify transferred bytes via protected SSH.

The authorized same-origin API streams `POST /operations/backup` (empty body, matching Origin); verify downloaded bytes and SHA-256 against its receipt. It refuses workspaces with account evidence. Use the private operator channel instead. Both routes require supported schema and Shadow mode; never overwrite existing operator output.

| Channel | Warning | Exclusive limit |
| --- | ---: | ---: |
| Browser | 224 MiB | 256 MiB |
| Operator (stderr warning) | 288 MiB | 320 MiB |

No request or preference raises these limits. Use the operator channel when browser export fails/approaches its limit. Check disk, growth, intervention time and separate held restore before adding runs; the 32 MiB margin is not a capacity guarantee.

### Held authority and obligations

An operator archive containing provider orders requires a stopped, paused account, terminal grant evidence, zero reservations and reconciled intents. The snapshot verifier replays the journal and original approval before dumping. A missing grant, unknown dispatch, disputed report or incompatible native receipt blocks the archive. Keep the original data and obtain independent reconciliation. Disconnecting or deleting a connection cannot resolve a financial effect. Revoked grant receipts cited by the ledger survive local removal. A restored target gets a fresh identity and generation with private access held. Never transfer browser or provider credentials with a backup.

Restore holds all new public reads and private access. Preserve later restrictions, charges, cooldowns and revocations from independently retained complete evidence; old grants/logins cannot recreate permission.

- Queue capacity/expiry: let traffic drain. Clock regression: check host clock. Duplicate: inspect the original. Never repeat a GET to repair local acknowledgment. A matching transport may close a proven unsent attempt or settle a known outcome with one bounded local retry. An unsent charge counts as a start, not provider success.
- An expired reader lease blocks new admissions. Each installed HTTP reader holds a shared lock on the order runtime directory through its last local repair. After interruption, the next physical read can retire abandoned slots only under the policy row lock, with every lease expired, a matching installation, volume and attempt record for each slot, and an exclusive kernel lock proving that all those readers have stopped. The database retains the interrupted set digest and count. Charges age normally. No response, delivery, order result or permission is inferred.
- If any reader is still running, a record predates that proof, or the mount or evidence changed, keep the hold. Require completion by the original owner or verified stopped-source recovery against the source lifetime and full outstanding digest. Active requests prevent sealing. Late duplicates have no effect. Operations reports 10-second start and completion windows separately from totals. Unattributed receipts remain unknown.
- [Read recovery](../polysia/read_recovery.py) conservatively recharges outstanding public units for a fresh window and holds private access. Verify original lifetime, target, final digest, continuity of limit revisions and terminal account evidence; the [isolated drill](../tests/recovery_fixture.py) exercises cap/pause/revocation. No exposed protected-installation release command. Losing source and independent final record leaves the hold intact.
- [Execution recovery](../polysia/execution_recovery.py) requires stopped source, same operator/accounts, exact backed-up posting prefix, draft receipts and all intervening restrictions. Clone starts stopped and fences the source generation. Preserve uncertain reserves; only an authorized operator may apply a verified absolute late result to the original intent, once. Conflicts, missing evidence or revoked access escalate to obligation owner. Rollback cannot reverse outside effects.

Protect final sealed record and archive off-host with integrity receipts independently authenticated by the recovery operator; restrict to operator and obligation owner. Exclude credentials, connection material and provider payloads. Retain the last proven recovery point and uninterrupted history through outstanding obligations and applicable financial retention; replace only after verified successor restore. Disposable drill proves protocol, not protected off-host custody/retrieval.

### When account history differs

Keep the target held if an account was added or replaced after the archive, or if an account in the archive is missing from the final record. The original owner must independently reconcile the addition, rotation or removal with the stopped source. Obtain a later verified archive and matching sealed record covering the same connections, access receipts, charges and obligations. Restore to a new isolated target. Never insert an inferred receipt, reimport a removed account or clear a hold by editing the database. If the source and matching evidence are unavailable, preserve the hold and refer outstanding orders to the obligation owner.

Even a verified revocation of the same connection permits only public recovery. Private access stays held. A fresh owner sign-in does not release it. Keep the recovered installation for reconciliation until a separately authorized private recovery procedure is qualified.

### Lost intervention reply

For an unknown order approval, sign back in to the same installation, reopen the account and check the original intent. Only the random client reference survives locally under a scoped digest. An empty list cannot establish refusal. **Resolve missing approval** returns any accepted record or permanently refuses that unaccepted intent under the account lock. It cannot cancel an order. If interrupted, use the same reference again. Resolve an accepted order through its own status check. Do not retry using a different intent.

After an app restart, check outstanding orders before replacing an expired read connection. For a settled wallet, verify the same owner and wallet, use Connect for Live or Renew Live connection with the matching private launcher and review the exact limits in Builder. Archived connections identify previous receipts only. Shared spending, fees and instruction counts carry forward. A terminal stop, unresolved dispatch, dispute or independent hold cannot be cleared by reconnecting. Treat leader coverage during the interruption as unknown. Compare the next verified leader interval with the last one you saw. Never replay a signal from the gap.

Refresh partial wallet evidence before relying on available funds. The signer scan advances in groups of eight pages and checks repeated identities across visits. Open orders must fit a single fresh, metered observation and agree on a second read. Each unfinished order lookup has its own continuation. An unconfirmed cash change, deposit or transfer cannot close an order. A separately authenticated, fully filled resting maker order on the same asset can explain a concurrent movement when the [fee rules](https://docs.polymarket.com/trading/fees), exact units, timing and complete trade evidence agree. It adds no local order or fee. A contradictory terminal set keeps the earlier receipt and blocks new risk and backup certification pending resolution.

A native acknowledgement identifies an order. Confirm each trade and the wallet change before releasing a commitment. If acknowledgement was lost before durable capture, preserve the installation and hold the original intent for provider reconciliation. Never infer identity from price, time or size. A restarted supervisor has a different identity. It cannot inherit a signing session, resubmit or release an earlier worker's uncertain order. A historical provider label alone supplies no real settlement or current authority. Never transfer the runtime socket volume to another installation.

Keep the original operation and order. Recheck access for that trading wallet and reconcile before another command. With separate intervention rights, retain the target, control revision and installation shown under **Pause from the host if this page is unavailable** or **Operator recovery**. Inspect the nonsecret target on the verified host.

```sh
python3 tools/ops.py execution inspect --target TARGET --operation ORIGINAL --json
```

Only with host intervention rights and reviewed control/lifetime plus a fresh UUID:

```sh
python3 tools/ops.py execution pause --target TARGET --lifetime INSTALLATION --revision CONTROL --operation NEW_UUID
```
 Inspect that same UUID if the reply is lost; missing receipt means unknown. Pause prevents new entries, preserving unresolved requests. Retain conflicting receipt/reservation and original conflict reference; do not retry an order or seal a contradictory ledger. Use authorized Wallets readback and authoritative original-order evidence, or escalate if authority is unavailable.

## Restore into an independent installation

Recover owner SSH access and the matching trusted checkout separately. Copy archive outside the checkout into an owner-only directory, mode 600; obtain original SHA-256 from the protected receipt (integrity is not provenance).

```sh
python3 tools/maintenance.py restore "$HOME/polysia-backups/workspace-001.dump" --sha256 "$ORIGINAL_SHA256"
```

For a future staged-update installation, generate a fresh name with `python3 -c 'import secrets; print("polysia-r-" + secrets.token_hex(15))'`; place matching trusted archive at root-controlled `/opt/<project>/releases/<revision>`, select via `/opt/<project>/current`, and restore there with `--installation`. Database retains that initialization mount through compatible updates. A randomly named clone stays bound to its original checkout. Never relabel/move active clone volumes to enable updates.

Restore refuses existing targets; only PostgreSQL starts, with new database/socket volumes and unprivileged owner. One transaction commits data, interlocks and a fresh workspace UUID. Runs record `restored_paused`, gap and new generation; entries pause, supervisor/poll tokens clear. Read fresh versions for every run/account; versions from other restores cannot authorize controls.

```sh
export POLYSIA_PROJECT="$RESTORED_PROJECT" # from receipt
export POLYSIA_PORT=18778                 # choose free loopback port
python3 tools/ops.py setup
python3 tools/ops.py shadow list
python3 tools/ops.py shadow export "$RESTORED_RUN_UUID"
python3 tools/ops.py start
python3 tools/ops.py status --json
```

Inspect selections/drafts through the protected tunnel; compare IDs, cash, reservations, lots, receivables, pending intents, results and journal to owner records. Reconcile activity beyond the archive and inspect current coverage before explicit Shadow resume. Only owner re-establishes supervision. No restored credentials or funded authority.

Checksum failure: retrieve verified copy. Rejected import rolls back and removes generated target. If interrupted target remains, verify identity, keep stopped and restore into a new project. Host replacement needs protected access, matching release and independent archive; verify application update and venue reconciliation separately.

## Install the stable channel

For a fresh workspace from an approved published release, use [Install an official release](../README.md#install-an-official-release). This selects the authenticated source and image under the protected `/opt/<project>/current` layout and enables the existing agent. It refuses to replace a different selected release. Do not use it to update existing installations.

For a private engineering installation without a published release, use an independently trusted, root-controlled systemd host with GitHub CLI supporting `gh release verify` and `gh release verify-asset`. Verify the revision, image digest, storage generation and source from the maintainer's protected receipt. Place the matching archive in `/opt/<project>/releases/<revision>` and select that directory with the root-owned `/opt/<project>/current` symlink. Start in the selected directory with the chosen project and loopback port. This manual engineering path can build the application; the operator must trust the initial tools before running privileged commands.

```sh
export POLYSIA_PROJECT=polysia-dev POLYSIA_PORT=18765
cd "/opt/$POLYSIA_PROJECT/current"
python3 tools/ops.py install --stable
```

The installed agent checks only the stable immutable release channel for `PolySia-Systems/PolySia`. It checks again after six hours or backs off after a failure. **Check stable releases now** queues a single discovery request on the installed host. Concurrent requests coalesce. A successful check is reusable for one minute. After failures the manual cooldown grows from two to fifteen minutes. **Check release** rereads the last host result without requesting another lookup. Neither action authorizes replacement. Verify the last check, target, impact and current version in **Operations → Maintenance → Updates and maintenance**. On a stale or unavailable channel inspect host time, network, CLI authorization, storage and the service before attempting a new check. An incompatible release needs a separately qualified transition. Withdrawal closes the offer. Keep the working application in place.

Save edits and verify obligations first. Confirm the named version once. Closing the browser does not cancel the accepted request. Sign back in and compare the original attempt, version, both image IDs and worker progress. If interrupted after one service switches, keep the workspace fenced and follow [installed recovery](#apply-an-operator-staged-application-update). A rollback restores compatible services only. Check committed work and external obligations independently.

For private rehearsal or subsequent approved promotion, preserve the original candidate and release-receipt ZIP files before CI expiry. Verify their identity using the trusted workflow run, tree, required checks and artifact digests. From the trusted source, prepare local files with the following command.

For the first official release (no earlier compatible release), prepare the same four assets without inventing an update predecessor:

```sh
python3 tools/release_supply.py "$BUNDLE" "$RECEIPT" "$RECEIPT_SHA256" --initial "$NEW_DIRECTORY"
```

For a compatible application-only update:

```sh
python3 tools/release_supply.py "$BUNDLE" "$RECEIPT" "$RECEIPT_SHA256" "$PREVIOUS_RELEASE" "$NEW_DIRECTORY"
```

Use a `sha256:` prefix on the receipt ZIP digest and, for an update, a prior release directory named by its full revision. The four outputs are the manifest, original source tar, compressed image and CI receipt. An initial-install manifest has no predecessor and cannot authorize an application-only update. When separately authorized to publish, target the exact 40-character commit SHA from the qualified source, not a branch name; the immutable release must identify that SHA and version. The host checks the repository, immutable tag, asset attestations, version, source, image, inputs and compatibility before offering a switch. Preparation grants no publication or rollback authority. A controlled origin cannot qualify actual GitHub attestations.

## Apply an operator-staged application update

Use this procedure only within [one compatible generation](architecture.md#application-update-boundary) on a qualified Linux host with systemd. Both trusted Git archives must carry the generation 2 marker and identical protected files. Keep older installations on their matching tooling. A changed agent, database initialization, durable dependency, control or recovery rule requires separate qualification and authorization.

Qualify the exact target image in isolated representative fixtures. Place the target trusted Git archive at `/opt/<project>/releases/<revision>` and keep `current` pointing to the installed revision until the update verifies. Enable from the selected, healthy checkout. Verify the copied `ops.py`, `workspace.py`, `release_update.py` and `release_supply.py` hashes and systemd service executable. The app receives read-only release status and a separate request volume without Docker socket access.

```sh
python3 tools/release_update.py --project polysia-dev --port 18765 enable
agent=/opt/polysia-dev/maintenance/agent/release_update.py
python3 "$agent" --project polysia-dev --port 18765 stage "$TARGET_REVISION" "$TESTED_IMAGE_ID"
```

Substitute the actual project and port. Use the installed agent for every subsequent command, including after app replacement. Repeating `enable` from the selected checkout can complete an interrupted setup. It refuses to overwrite different copies or units. Before staging, inspect any unit override, stale systemd definition or inactive path or timer. Resolve outstanding requests with the original matching tools. Never transfer approval to a different target.

Before requesting an update, pause monitoring and reconcile pending work. Keep both services in verified nontrading maintenance. Verify the selected revision, database, worker and image after a switch or rollback. Prior signing sessions and installation bindings cannot authorize a different revision. To return to an existing owner setup after a compatible change, use Install and open with the exact selected candidate and its independently verified receipt. This requires the completed update record, unchanged storage, a matching database identity and the installation halt. Reopening after rollback requires the original binding. Shutdown, update and operator maintenance all refuse active account records or a retained provider mandate where custody cannot be verified. The maintenance gate requires a stopped account, zero reserves and a final replay receipt showing zero unsettled or retained shares by opening. Any later event invalidates that receipt. A stopped mandate alone cannot establish that external positions are safe. Keep management running and arrange verified custody. Never delete account history to obtain admission. For a selected stable installation, run the protected archive command from the current release as root, retain the private file and record its cutoff. From the matching Windows launcher, select the verified SSH target and choose **Verify private return**. Check the displayed installation suffix against the saved shortcut. It verifies private return over SSH without issuing a sign-in code. Initial replacement requires a matching exported installation and release, unchanged archive bytes, a snapshot within the last 24 hours and private return verified within 15 minutes. These intervals are admission limits. The uncovered interval starts at the receipt cutoff. A newer final seal and independent recovery custody remain separate obligations. If either check fails, the current services stay up. Resolve the specific host refusal before retrying the original request.  Read `GET /api/release-status` and request the exact staged offer through authorized same-origin `POST /api/release-request` ([contract](../contracts/polysia.openapi.json)). Persist request; systemd watches and rechecks every 30 seconds. Expect brief disconnect; inspect status/progress before retry. Completion verifies both staged service images, HTTP/SQL readiness and expected commit.

Admission lock reconciles previous completed request before staging. Other requests/holds block; repairing inconsistent unaccepted offer produces fresh ID, requiring renewed verification. Accepted requests retain identity; write hold blocks ordinary install/start until verified. On public/host disagreement retain request and reconcile both records before staging/retry. Inspect phase/readiness, resolve blocker and retry same release:

```sh
python3 "$agent" --project polysia-dev --port 18765 status
```

After resolving the blocker, run `python3 "$agent" --project polysia-dev --port 18765 retry`.

If compatible target cannot start, use `rollback` on that agent only if current data remains compatible with the previous verified application. Keep both necessary archives/images, original database release directory, network and volumes. Changed storage may block failure notice; preserve hold until identities and request reconcile. Preserve post-update committed work; reconcile external obligations before resuming. Host-specific release requests are excluded from workspace backups.

## Retire verified resources

Work on one explicitly authorized installation at a time. Remove proven unused resources; protect current backup, independent receipt, required history, installed agent and all real consumers/recovery resources. Stop on uncertain scope, ownership or recovery proof. Age alone proves nothing.

1. Record approved project, absolute paths and immutable identities outside checkout. Inspect installed and displayed release status, current link, both sides of last job, request directories/notices/holds/pending writes; resolve outstanding work.
2. Use installed modules in one process: hold installation lock, matching workspace claim and offer lock in agent order while checking/removing resources. Disposable restore needs its own claim; prior status releases locks.
3. Inspect all running/stopped containers, labels, images, volumes, network peers, bind sources and aliases with `docker ps -aq --no-trunc`, `docker inspect`, `docker image inspect`. DB may mount `deploy/001-owner.sql` from its original release; companion may use another checkout. Protect every real consumer.
4. Immediately reverify candidate acquisition/ownership, resolved location, ID and absence of active writers. Refuse links, changed/unknown objects. Remove only project-qualified unused image alias with `docker image rm "$ALIAS"` after verifying required recovery has a separate reference; individually remove verified private temporary files/retired display wheels and use `rmdir` only for empty directories. No global prune or forced deletion. [Isolated drill](../tools/tests/recovery.py) owns its acquired resources only.
5. Inventory after interruption/completion; second pass removes nothing. Compare surviving identities, bindings, disk/shared layers; verify next update and separate paused restore. Stop on uncertain scope or proof.

## Reconstruct disposable deployments

Verify authorized host, reprovisioning access, writers and isolation. Protect unrelated services and external obligations. Install accepted archive using [development release](../README.md#run-the-development-release) with fresh project/database; confirm both images/revisions, healthy schema, Shadow and disabled Live. Exercise installed readiness/operator paths and separately verify changed backup/restore/update paths using representative fixtures.

## System Monitoring

[Monitoring guide](operations/monitoring.md) owns isolation, credentials, stop/start, collection checks and scoped investigations. Monitoring is not required for readiness, backup, restore or update; an outage cannot establish absence of activity.
