# M2 bounded Shadow cycle

**Status:** Partial. Executor evidence covers one operator-managed, nonfinancial run. Independent candidate review and integration belong to the coordinator. No product economic conclusion follows from this fixture.

**Identity:** Base `802ffee6593f94f1bc751b5eeb1448f817bf9e53`, first transactional candidate `c83a2f2c83b937ddca1e9696ccf1ab70dee83b8d`, qualified code `588b37b94e5f80c44e2397a8846a687d1c8520a5`, branch `feat/shadow-cycle`. The Shadow worktree is separate from the M1 branch. The read-only M1 qualification seam used `discovery_schema.py` and `discovery_data.py` from `8009d1af6d5f7ed8377b48b2485406a7df1b630c`.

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

Activation snapshots one leader, version-1 hold-through-resolution policy, budget and first eligible fixed entry per outcome. It creates a new run with independent hypothetical funds. Stale draft revisions fail. A run waits for its next explicit poll. A poll reads at most 20 public activities, four candidate books and the current set of open-lot resolutions, with a 16-second SDK deadline. Operator gaps beyond 30 seconds or page truncation suspend entries and require review and resume. Resume sets a fresh entry cutoff. A late observation, missing book time, unsupported activity or insufficient minimum can produce zero entries. Only verified binary V2 outcome identities are eligible.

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

## Acceptance boundaries and next action

| ID | Executor evidence and remaining boundary |
| --- | --- |
| Q02, A02, A11 | Installed CLI and draft revision snapshots exercised. Browser activation, preview-to-run parity and integrated release checks remain due. |
| A03, A04 | Replayed copied-lot partial entry/reduction/exit, split input and terminal payout. Public v1 uses wallet-relative SDK trade activities. V2 attributed sale inputs require labeled replay evidence. Broader aggregate/complementary actions and reliable public source-lot attribution are unsupported. |
| A05, A07 | Independent hypothetical capital and explicit Predictions eligibility. Joint simulated accounts, live execution, Perps and selection-return claims are unsupported. |
| A13, A14, A15 | One leader per run, 64 intents, 512 ordinary observations and one pending order. Concurrent duplicate/recovery and bounded fresh-cutoff tests passed. Sole engine absence, mixed sustained load and long-running source continuity remain unqualified. |
| A16 | Full-run JSON reconciles this fixture. Dated period exports and rendered reconciliation remain due. A public position reaching a provider-confirmed final payout has not been witnessed end to end. |
| A18 | Repository branch, tests, fixture, commands, candidate hashes and retained namespace identify the continuation. Independent acceptance remains pending. |

The next step is independent execution on the integrated M1/M2 tree, including UI status/export reconciliation, live-source freshness and the declared load scenario. Additional independent runs have separate budgets. Real financial authorization, paid services and performance claims are outside this packet.
