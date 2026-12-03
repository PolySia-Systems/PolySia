# Per-run Shadow observation coverage

Base `b7506964e9e8bff34bb83a6f8b54883a5b82132f`. The executor owns a bounded A15/A16 report increment with Q01/A10 checks on the existing Shadow run and UTC period views. Initial checkpoint 30 minutes and investigation allowance 90 minutes. Stop at an exercised immutable candidate for independent review. The earlier settlement demonstration provides a reference population. Preserve read-only reporting, historical inputs, source selection, simulated execution, financial postings and supervision controls.

The returning operator previously had to group the raw journal. On a private copy of the stopped Helsinki `polysia-forward-qa` database, the base full-run export contained 69 completed public polls, 189 stored observations, six gap declarations and four clipped activity pages. The report had no coverage summary. The isolated copy was mounted at `polysia-coverage-qa` on port 19936. The original source volume was mounted read-only while stopped. No worker runs in this project. A read never initiates a poll.

## Report contract

`GET /api/run`, full `GET /api/run-export` and CLI status/export share `observation_coverage`. Date-range exports provide the selected summary in `period.observation_coverage` and the full-run summary in `snapshot_at_export.observation_coverage`. Count journal entries in the same repeatable-read transaction as the rest of the report. Selected UTC calendar dates use journal time with an inclusive start and exclusive end. The [typed response](../../polysia/shadow_coverage.py) defines fields and nullable values.

- `source` is the run's public or replay input. `recorded_observations` counts newly stored observation identities (including resolutions). `gap_declarations` counts explicit journal entries of kind `gap`. A single read can record an incomplete page and a gap declaration. Other entry-control conditions remain available in the run state and journal.
- For public runs, `public_polls.completed` counts committed poll completion receipts, including reads with an activity continuation. For a committed poll, `first_receipt_ms`, `last_receipt_ms` and UTC period assignment use the timestamp captured after the batch of upstream reads, before per-event processing and the database commit. A batch received before midnight belongs to the earlier UTC date even when processing finishes the next day. Machine consumers receive `time_basis: public_batch_received_utc`. A failure, cadence skip or ownership deferral is not a completion. The journal cannot establish total attempts, deferrals, missed events, uninterrupted availability or a poll success percentage. `deferred_attempts` is null.
- `page_receipts` counts completions that explicitly classified activity-page continuation. `incomplete_pages` counts affirmative flags and is null when no receipt classified the page. A continuation gives no count of unseen activities.
- `duplicate_receipts` counts completions carrying a valid duplicate tally within the total decision count. `duplicate_deliveries` is the sum for that subset, including known zero, and is null when the subset is empty. The running poll already classified duplicate deliveries. Its completion receipt now retains this count alongside the existing fields. Historical rows are never inferred from volume or rewritten. Replay has no public poll measurement and returns `public_polls: null`.
- Use the existing run evidence view, exports, precise accounting and UTC boundaries. No new data service, database migration or financial permission is required. Public and replay fixtures exercise the browser and export parity. Remaining acceptance includes independent review of the exact candidate.

## Installed executor evidence

Application candidate `b103578570ee8b20f930b73d7fcb8237ceeb29c9`, branch `codex/shadow-observation-coverage`. Helsinki image `sha256:e539c574807ba5844935c87bc6eb7265a14027cf597300e756221e0bccd115ec`. The app and db ran in `polysia-coverage-qa` on loopback 19936, with Shadow mode, live disabled, CPython 3.14.10, PostgreSQL 18.7/schema 1, NautilusTrader 2.0.0rc10 and polymarket-client 0.21.0. Only the cloned QA database received test runs. The earlier public observation database remained stopped.

On the copied historical run, status and full export agreed on 69 committed polls whose public batches arrived from 22:26:22.745 to 22:49:24.374 UTC on December 2, 2026. Other results were 189 recorded observation identities, six explicit gap declarations, and four incomplete pages among 69 classified polls. None of these 69 receipts contained the newly introduced duplicate tally. Duplicate deliveries and deferred attempts were null. The report does not calculate the number of unobserved events or an availability percentage. Contrast the reproduction at the base with the final scoped UI and export.

On the new producer, repeat delivery of two identical activities in two completed clipped polls recorded two unique identities and a measured duplicate total of two across both receipts (the first explicitly zero). Controlled overlap, the real 16-second SDK deadline, failed reads, subscriptions, reservations, historical holdings, and replay checks passed. Date-range checks included missing and malformed legacy fields. Two keyboard browser journeys checked the full/selected coverage denominator, replay semantics, controlled read failure, download equality and narrow/desktop layouts. The browser check issued zero mutations in the coverage journey.

The first desktop render gave the run list the wider column and left timestamps and counts wrapping in 360 pixels. The selected run now gets the wider column and aligned labels and values. Final Edge 158.0.4370.45 captures of the copied public report covered 332 pixels in a 390-pixel viewport, and 712 pixels at 1366, with no document overflow or page error. The browser suites reached seeded fixtures through the real recent-run directory. After creating more than 50 newer QA runs, the retained old run fell outside that existing bounded directory. For the two retained-run images only, a local browser response supplied its directory row; its run detail and export came from the installed backend. [Narrow capture](../design/evidence/public-poll-coverage-390.png) and [desktop capture](../design/evidence/public-poll-coverage-1366.png).

### Reproduction commands

```powershell
$rev='b103578570ee8b20f930b73d7fcb8237ceeb29c9'
git archive --format=tar.gz -o ../coverage-$rev.tgz $rev
scp ../coverage-$rev.tgz Hetzner-Finland-Helsinki-01:/opt/polysia-coverage-qa/
ssh -nNT -o BatchMode=yes -o ExitOnForwardFailure=yes -o ServerAliveInterval=20 -o ServerAliveCountMax=3 -L 127.0.0.1:19936:127.0.0.1:19936 Hetzner-Finland-Helsinki-01
```

The optional private clone used a stopped source with a read-only mount. A fresh empty QA volume and the fixture below suffice to reproduce all automated checks. The QA Compose overlay sets the default subnet to a verified free `10.245.36.0/28`.

```sh
rev=b103578570ee8b20f930b73d7fcb8237ceeb29c9
cd /opt/polysia-coverage-qa
mkdir -p "$rev" && tar -xzf "coverage-$rev.tgz" -C "$rev" && cd "$rev"
POLYSIA_PORT=19936 docker compose -p polysia-coverage-qa -f compose.yaml -f ../network.yaml up -d --build --wait db app
curl -fsS http://127.0.0.1:19936/health
docker inspect polysia-coverage-qa-app-1 --format '{{.Image}}'
docker compose -p polysia-coverage-qa -f compose.yaml -f ../network.yaml run --rm --no-deps -T -e POLYSIA_SHADOW_TEST_DB=1 -v "$PWD/tests:/app/tests:ro" app python -m unittest -v tests.test_shadow_burst tests.test_shadow_cycle
docker compose -p polysia-coverage-qa -f compose.yaml -f ../network.yaml run --rm --no-deps -T -e POLYSIA_SHADOW_TEST_DB=1 -v "$PWD/tests:/app/tests:ro" app python -m tests.seed_period_report
```

```powershell
cd tests/browser
npm.cmd ci --ignore-scripts --no-audit
$env:POLYSIA_TEST_URL='http://127.0.0.1:19936'
$env:POLYSIA_BROWSER_CHANNEL='msedge'
npm.cmd test -- shadow-period.spec.js --reporter=list
```

Final installed results were 24 Python tests in 36.857 seconds and two browser tests in 9.3 seconds. Raw build and backend outputs are in `/opt/polysia-coverage-qa/b103578570ee8b20f930b73d7fcb8237ceeb29c9/{build.log,coverage-unittest.log}`; Playwright artifact paths are under `tests/browser/test-results/` in the executor worktree. Independent review owns the acceptance decision.
