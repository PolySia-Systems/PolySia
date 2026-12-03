# M2 bounded Shadow cycle

**Status:** Partial. Executor evidence covers bounded operator-managed and explicitly supervised nonfinancial runs. Independent candidate review and integration belong to the coordinator. No product economic conclusion follows from this fixture.

**Identity:** Base `802ffee6593f94f1bc751b5eeb1448f817bf9e53`, first transactional candidate `c83a2f2c83b937ddca1e9696ccf1ab70dee83b8d`, initial qualified code `588b37b94e5f80c44e2397a8846a687d1c8520a5`, current qualified code `db8631fbe25cd918baeeea5fda613b77ac1a83e5`, branch `feat/shadow-cycle`. The Shadow worktree is separate from the M1 branch. The read-only M1 qualification seam used `discovery_schema.py` and `discovery_data.py` from `8009d1af6d5f7ed8377b48b2485406a7df1b630c`.

**Contract and checkpoint:** Master Plan 2.0 sections 8, 10 and 11. The executor resumed the preceding packet against the unchanged baseline and acknowledged the reviewer's requirements for source-sale attribution, finite recovery and independent cash. The coordinator received both candidate identities. The packet began 15:10 UTC on 2026-12-02 and reached the 30-minute checkpoint with a tested candidate, CLI export and restart evidence. The 90-minute investigation allowance was not exhausted.

## Operator commands

In a composed installation, run `python3 tools/ops.py shadow --help`. All commands emit JSON on success. A public run requires the integrated M1 schema and one saved draft. Use its UUID and current revision.

```sh
python3 tools/ops.py shadow activate "$DRAFT" "$REVISION"
python3 tools/ops.py shadow list
python3 tools/ops.py shadow poll "$RUN"
python3 tools/ops.py shadow status "$RUN"
python3 tools/ops.py shadow pause "$RUN"
python3 tools/ops.py shadow resume "$RUN"
python3 tools/ops.py shadow recover "$RUN"
python3 tools/ops.py shadow export "$RUN" > shadow-run.json
```

Activation is idempotent for a saved draft UUID/revision, including concurrent callers. Reusing the activation does not resubscribe a removed run. Save a newer revision or duplicate the draft for an independent second run. Each new activation snapshots one leader, version-1 hold-through-resolution policy, budget and first eligible fixed entry per outcome. It creates a new run with independent hypothetical funds. Stale draft revisions fail. A run waits for its next explicit poll. A poll reads one page of at most 64 public activities, four candidate books and the current set of open-lot resolutions, with a 16-second SDK deadline. Operator gaps beyond 30 seconds or page truncation suspend entries and require review and resume. Resume sets a fresh entry cutoff. A late observation, missing book time, unsupported activity or insufficient minimum can produce zero entries. Only verified binary V2 outcome identities are eligible.

For a reproducible synthetic run, choose the reduction policy explicitly. Copy the returned UUID into `RUN`. The example assumes UTC epoch milliseconds, synthetic USD collateral, a USD 20 budget and USD 10 first-entry cap including assumed fees.

```sh
python3 tools/ops.py shadow start-replay --leader 0x1111111111111111111111111111111111111111 --budget 20 --entry 10 --policy 2 --start-ms 1800000000000
python3 tools/ops.py shadow replay "$RUN" < tests/fixtures/shadow-cycle.json
python3 tools/ops.py shadow replay "$RUN" < tests/fixtures/shadow-cycle.json
python3 tools/ops.py shadow export "$RUN"
```

Each observation includes a participant-relative action, unique source ID, native outcome, source and receiver timestamps. A book contains its source and receipt times, best bid/ask and finite sizes, minimum shares and tick. Version 2 additionally requires an attributable source lot and its original total shares at entry. Later attributable sale fragments create a cumulative sale target against the original follower lot, capped by its confirmed remaining shares. Each submitted IOC consumes its book snapshot once per outcome. Partial and zero fills have no implicit retry. A subsequent eligible sale can reduce the remaining cumulative target using a fresh book. A separately timestamped final payout creates a receivable. Its modeled 60-second return to spendable cash requires the next qualifying observation or poll.

## Authority and reuse

PostgreSQL serializes one pending intent per run. It commits observation, approval and reservation together ahead of matching. A second transaction uses a run-row lock, rebuilds only the bounded per-outcome Nautilus `BacktestEngine` history and compares persisted fills before posting new results. Final order fields, IOC, fill identity/side, limits, size and reservation are checked. Storage failure leaves the prior commitment in place. A simulated engine replay has no external venue effect. Cancellation of an unsent buy holds the same run lock as matching. An acknowledged terminal partial fill releases its unused reservation. No execution adapter, signing key, external order or account is configured.

The policy uses the leader's fill price as a zero-adverse-deviation limit and the follower's executable quote for its IOC. Source and processing delay limits are 30 seconds. Synthetic depth is top-of-book only, two decimal shares and up to four price decimals. The explicit product fee is 1% of gross, rounded upward to a micro-dollar. Engine fees are zero to avoid charging it twice. Open shares are unmarked and the journal distinguishes cash, reservations, fees, gross proceeds, receivables and spendable funds. Public resolution uses the pinned official SDK's terminal status, binary condition and per-outcome payout pair, independent of price or scheduled close. Disputed, nonterminal and missing conditions remain visible at poll time. The SDK and engine lock remain unchanged.

## Helsinki evidence

Release namespace `polysia-shadow-qual` only. Helsinki x86_64, CPython 3.14.10, NautilusTrader 2.0.0rc10, polymarket-client 0.21.0, PostgreSQL 18.7. The immutable candidate tar was prepared using `git archive -o candidate.tar 588b37b94e5f80c44e2397a8846a687d1c8520a5` and extracted in `/opt/polysia-shadow-qual/588b37b94e5f80c44e2397a8846a687d1c8520a5`. The built image ID reported by Docker is `sha256:245ec19376b5e06c5ad662279b7e40c5b3f2138c1e2602841e5c714bda8050ad`; its build config digest is `sha256:5a753c553c1290e641dc3b7d7c66c8576ba4ceb642d2a7f62c7dfb4e16a75a7c`.

```sh
export POLYSIA_PROJECT=polysia-shadow-qual
python3 tools/ops.py setup
docker compose -p polysia-shadow-qual run --rm --no-deps -T -e POLYSIA_SHADOW_TEST_DB=1 -v "$PWD/tests:/app/tests:ro" app python -m unittest discover -s tests -p test_shadow_cycle.py -v
python3 tools/ops.py shadow --help
```

Six integration tests passed in 1.629 seconds. They exercised the native matcher and PostgreSQL. Four concurrent deliveries produced one approval. A forced SQL division-by-zero after matching rolled back result accounting while preserving the previous committed reservation. Two concurrent recovery attempts generated one cash effect. Unknown/mismatched sale attribution, stale/pre-activation input, price mismatch, minimum, pause, conflicting identity and fragment equivalence were exercised. An unfilled residual of a ten-share partial entry remained canceled. An eight-share remainder exited after a two-share partial sale. A separate zero-payout settlement returned exactly zero.

The installed CLI processed the six-event fixture on run `902fc3d5-644a-4744-8fad-49a1675e7ca6`. The first submission reported six recorded observations. Fully redelivering it reported six duplicates. The consistent machine export contained six observations, four intents and seventeen journal events, with final spendable USD 22.205000 and fees USD 0.095000. The retained redacted full export on the qualification host is `/opt/polysia-shadow-qual/demo-export.json`, SHA-256 `f334b4169264726f4d9063b473c4e093d3f2fd8cd8ad40454fc5902107cf84ef`. Runs have different UUIDs on a rerun.

The official public client returned wallet `0x5e98d685702cbc2572cf5b5976e50a6aba246ba6` via `await client.list_trades(page_size=1).first_page()`. The M1 store saved a selection and draft `296d0e7a-4961-4e00-b793-a71e5e9b6975` at revision 1. Activation produced public run `88a5e689-b8ba-497b-93a5-5af4ed082d98`, USD 20.00 budget and USD 5.00 entry, at 1796225659350 ms. Its explicit first poll at 1796225659730 ms returned zero actions. A separate bounded historical `list_activity` read returned five source rows for that wallet. The latest source BUY occurred at 1796225497000 ms, received at 1796225660026 ms, outcome `518979044576825731427500786350716075637050735711114562192217197612577587200`. It predates activation and was never submitted. This public-read proof used the M1 seam with the in-progress Shadow code; the subsequent CLI restart check used the immutable code candidate.

```sh
python3 tools/ops.py shadow pause 88a5e689-b8ba-497b-93a5-5af4ed082d98
docker compose -p polysia-shadow-qual restart db
docker compose -p polysia-shadow-qual up -d --wait db
python3 tools/ops.py shadow status 88a5e689-b8ba-497b-93a5-5af4ed082d98
```

The same draft revision, USD 20.00 spendable and `paused=true` survived database restart and independent one-shot CLI processes. This namespace retains its qualification database. No poll loop or trading worker is running.

## Explicit supervision and activation races

At the 15:40 UTC checkpoint the coordinator extended the packet to bounded supervised public polling and concurrent saved-draft activation. The executor acknowledged both revisions before proceeding. Code candidate `db8631fbe25cd918baeeea5fda613b77ac1a83e5` adds a 2-run limit across the installation, a per-run 10-second cadence, independent concurrent 16-second SDK deadlines and one-shot or supervisor-owned execution. New runs start unsubscribed unless the user explicitly enables supervision during activation. Use `shadow supervise <run>` for an existing run. Removing a subscription with `shadow unsupervise <run>` pauses entries, suppresses unsent buys, increments its generation and preserves existing obligations. Re-subscribing preserves that pause. Use a separate `shadow resume <run>` when fresh input is intended. A worker acquiring a run recovers its pending intention before a new observation poll. Each result write checks current ownership under the same row lock as state or journal writes. A competing process cannot reuse an obsolete poll after ownership changes.

The supervisor service command is `python -m polysia.shadow worker --serve`. `python3 tools/ops.py shadow worker --cycles 1` runs one explicit bounded poll cycle. An empty subscription set makes zero SDK calls. Routine status and export do not subscribe a run. With the worker absent, use status, export or explicit one-shot polling for existing exposure. A read gap exceeding the qualified window requires a fresh resume.

On Helsinki, the new immutable candidate was extracted into `/opt/polysia-shadow-qual/db8631fbe25cd918baeeea5fda613b77ac1a83e5`. `docker compose -p polysia-shadow-qual build app` produced image ID `sha256:74ef1dbd7c92155de351565850a7477aff122eefcde6f06460e921bc0f032f93`. From that directory the executor ran the following. Both extra read-only files are the two M1 modules at the exact revision recorded above, required because this feature branch starts at M0.

```sh
docker compose -p polysia-shadow-qual run --rm --no-deps -T -e POLYSIA_SHADOW_TEST_DB=1 \
  -v "$PWD/tests:/app/tests:ro" \
  -v /opt/polysia-shadow-qual/impl-check/polysia/discovery_data.py:/app/polysia/discovery_data.py:ro \
  -v /opt/polysia-shadow-qual/impl-check/polysia/discovery_schema.py:/app/polysia/discovery_schema.py:ro \
  app python -m unittest discover -s tests -p test_shadow_cycle.py -v
```

All eight tests passed in 2.486 seconds, with zero skipped. Four concurrent activations yielded one run UUID. A changed revision required a new activation and preserved the old run's entry cap. With two subscribed runs, a third subscription failed visibly. One deliberately held source call remained pending while the other run completed its poll and the operator read real PostgreSQL state. A second worker deferred its two overlapping polls. Removing/re-enabling the slow subscription fenced its old in-flight result. The pause survived rejoining and a subsequent explicit resume advanced the admission cutoff. This mixed-load check used a controlled source delay, actual database locks and real independent threads.

A separate installed test ran exactly one actual SDK poll against the paused public sample. The initial `worker --cycles 1` returned `{"polls":[],"subscriptions":0}`. After `supervise`, the sample retained its pause and generation 1. Its one-shot worker returned `observed=0, clipped=false, observed_ms=1796226444260`. The executor immediately ran `unsupervise`. With no subscribed fixtures, `docker compose -p polysia-shadow-qual run -d --no-deps --name polysia-shadow-qual-worker-stop-test app python -m polysia.shadow worker --serve` started a real supervisor process. Its log reported zero subscriptions. The executor stopped and removed that container with `docker stop -t 5` and `docker rm` on its exact created ID. Independent `shadow status` returned the retained paused run while the worker was absent. A fresh worker invocation again reported zero subscriptions. The test stopped with no active worker or subscriptions. A prolonged production soak and a genuinely delayed external provider response remain unqualified.

## Acceptance boundaries and next action

| ID | Executor evidence and remaining boundary |
| --- | --- |
| Q02, A02, A11 | Installed CLI and draft revision snapshots exercised. Browser activation, preview-to-run parity and integrated release checks remain due. |
| A03, A04 | Replayed copied-lot partial entry/reduction/exit, split input and terminal payout. Public v1 uses wallet-relative SDK trade activities. V2 attributed sale inputs require labeled replay evidence. Broader aggregate/complementary actions and reliable public source-lot attribution are unsupported. |
| A05, A07 | Independent hypothetical capital and explicit Predictions eligibility. Joint simulated accounts, live execution, Perps and selection-return claims are unsupported. |
| A13, A14, A15 | One leader per run, 64 intents, 512 ordinary observations and one pending order. Two supervised runs, slow source isolation, remove/rejoin fencing, real supervised process removal/return, concurrent duplicate/recovery and fresh-cutoff tests passed. Long-running source continuity and package removal remain unqualified. |
| A16 | Full-run JSON reconciles this fixture. Dated period exports and rendered reconciliation remain due. A public position reaching a provider-confirmed final payout has not been witnessed end to end. |
| A18 | Repository branch, tests, fixture, commands, candidate hashes and retained namespace identify the continuation. Independent acceptance remains pending. |

The next step is independent execution on the integrated M1/M2 tree, including UI status/export reconciliation, live-source freshness and the declared load scenario. Additional independent runs have separate budgets. Real financial authorization, paid services and performance claims are outside this packet.

### Qualification of the 64-row public activity page

Independent reviewer ACCEPT for bounded A14/A15 at `3506b292ed366685dc67c0838f46e36d18a1c5db` from protected `8c9f9a7c24adca5109efe8925125f5e3000f8788`. The reviewer exercised the official SDK response envelope and ordinary worker on separate Helsinki resources, observed four cold native fills and verified both continuation outcomes at exactly 64 rows. Unusable book candidates counted against the four-key limit.

Historical fixed-window reads with SDK 0.21.0 used four windows that originally clipped at 20 rows. Single 64-row reads returned 23, 39, 28 and 31 activities in 104, 167, 105 and 106 ms respectively. The 100-row control returned the same canonical events. Eligible distinct book counts were two, four, four and two. The historical comparison is retained in the reviewer's `polysia-review-forward26/historical-activity-page.json`. These backreads do not establish original real-time coverage or historical fills.

For the installed controlled burst test, the executor used a dedicated PostgreSQL 18.7 volume, CPython 3.14.10 and Nautilus 2.0.0rc10. With a fresh run, 21 and 64 complete activities produced one and four actual simulated fills in 2.057 and 2.299 seconds. A full 64-row page with continuation and a short 21-row page with continuation produced zero entries. A 65-row burst served one 64-row page, recorded a gap and produced zero entries in 1.898 seconds. Four failed market candidates across 64 repeated observations led to four metadata calls and two empty-book reads. A malformed oversize page failed in 0.060 seconds. The 16-second SDK deadline canceled a hung read in 16.082 seconds. Both errors cleared poll ownership and retained the gap.

Reproduce with the test step for `tests/test_shadow_burst.py` in the repository workflow. The executor log is `/opt/polysia-burst-qa/releases/3506b292ed366685dc67c0838f46e36d18a1c5db/qa-burst.log`. Durations describe these executions. Sustained multi-wallet throughput and live venue execution remain unverified.
