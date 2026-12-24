# Saved selection review

The [v1 schema](../../contracts/selection-review-v1.schema.json) and [loopback OpenAPI](../../contracts/polysia.openapi.json) own wire shape, units, scope and receipts.

## Review contract

`GET /api/selection-review?address=0x…` compares an immutable saved Predictions selection with one public standing. Read on demand; key by response version and canonical address, fence stale replies and show state, evidence times and safe action together.

| Result | Meaning |
| --- | --- |
| 200 | Four schema-defined states; baseline retained even on provider failure. |
| 400 / 404 / 503 | Invalid query or scope override / missing selection / storage failure. |

Compare the same wallet, Data API v2 category (overall, sports or esports), provider window and ordinal PnL rank. Lower ranks are better; use standing read time, not unrelated profile timestamps. Baseline time ≤ selection time < later read time; RFC 3339 explicit zone, seconds 00–59, up to six fractional digits. Only changed rows carry movement, exactly matching both ranks. A cache hit on the same receipt means waiting; a fresh scoped rank needs no profile. Null rank, absent standing, missing scope and missing time prohibit movement. Reject inconsistent receipts without replacing confirmed evidence. Two standings establish neither save rationale, sustained performance nor copy suitability.

## Predictions reads

- `GET /api/explore-board?family=predictions&period=week&sort=pnl`: retain scope and cursor. Choose family/window before loading panels. Predictions topics differ from instrument families; Overall includes Combos.
- `explore-wallet` standing and `explore-detail` statistics are independent. Retain the successful source; empty rows ≠ failed read (503), null ≠ measured zero. Only scoped standing can support a new saved selection.
- `X-PolySia-Position-Identity: 1` requests position identity for rule lookup; omitted fields differ from null/unavailable identity. Use the entire identity; V2 checks outcome position ID, earlier markets token ID.

## Research evidence and selection

Keep original event and clock; count every observed buy within the sample, including time-only `unattributed_buy_at`. Do not infer identity or cash from ambiguous trades.

Save by server observation ID, canonical wallet, period, family and category; reinspect after ten minutes or a newer receipt. First save is immutable, repeated committed save returns original; label/note/visibility edits require revision. Hiding retains evidence, drafts and runs. Predictions drafts require saved Predictions wallets. Normalized standing and budget facts have SHA-256 scope-and-clock IDs; recent research shares 512 slots. Capture failure permits viewing but not new saves or positive budget decisions. Cache source operations for 60 seconds with one-hour outage fallback, coalescing identical reads; upstream concurrency ≤ four.

### Budget and execution evidence

Evaluate selected wallets in order using the qualified Shadow book, delay, tolerance, fee and fixed-entry rules. `X-PolySia-Entry-Illustrations: 1` requests initial full-allowance count and one-way amount-to-shares illustrations. Only captured fits supply conversion; missing/stale/rejected/unrecorded quotes cannot. Preserve original explanation after expiry, distinguishing absent from retained historical quote.

Check executable ask, source clock, shares, gross, assumed fee, full reservation, minimum, visible depth and `x-shadow-entry` precision. Below-minimum orders fail; a partial Shadow fill may still be below the separate shortlist screening threshold. Full-allowance counts assume full use, no returns, distinct eligible opportunities, capture and liquidity. Respect spendable cash after reservations and remaining approvals; pending intents, pauses, gaps or disputes hold new entries at zero. Counts grant no authority and predict no fills.

First/latest chosen budgets retain observation, wallet, clock, sample, budget, allowance, exit policy, reason, wording, minimum (if known) and historical fit quote through eviction or hiding. Link runs by activated draft identity, revision and leader. Only the independent UTC financial journal owns activation, commitments, settlement, filled/unfilled/skipped counts and current or historical cash shortage (available and required USD). Exclude allocated capital; report results only across reconciled settled boundaries with complete cash evidence, no open shares or unresolved obligations.

The dated Independent reader validates the exact journal prefix before daily projection; raw exports stay unchanged. Polls do not cancel holds, resumes affect future intervals only. Compare distinct subjects only with identical frozen terms and UTC bounds. Comparative sort requires both measures; otherwise retain individual values and explain the original order.

### Measured coverage

See [scoped acceptance evidence](../acceptance.md#requirement-map). Bounded public boards demonstrated sampled pagination and distinct wallets; Perps rejected cross-window continuation, Predictions Sports/Esports standings matched rank-one rows. Not population or natural execution coverage. Public Perps fills lacked reconstructed closed lots and authenticated equity history. Sampled budget evidence was insufficient for positive buy/depth feasibility.

### Historical feasibility and natural Forward

A timestamped historical price bucket can support a conditional fee/sizing calculation, but not a shorter executable opportunity without clocks and depth. Exit-only reconstruction also needs starting inventory. Exact captured books and clocks support a single observed fixed-entry calculation; missing books mean insufficient evidence. A bounded idle Independent run does not establish eligible entry/exit, longer cadence or provider correction. Forward and Replay qualify separately.

### Reproduction and recovery

Use a fresh nontrading PostgreSQL project matching the [runtime pins](../technical-baseline.md), exact installed app derivative and stopped isolated worker; verify isolated project, revision and [required fixture boundary](../../.github/workflows/ci.yml) ([Compose](../../tests/ci.compose.yaml)).

```sh
docker compose -f compose.yaml -f tests/ci.compose.yaml run --rm --no-deps -T app \
  python -m unittest -v tests.test_research_decisions tests.test_discovery tests.test_selection_review tests.test_explore tests.test_wallet_identity tests.test_wallet_positions tests.test_watch_overview
```

Verify receipt scope, affordability, depth, fees, clocks, adverse quotes, capture failure, invalid budgets, deduplication, conflict, hidden bookmarks/draft links and instrument separation. [Restore independently](../recovery.md#restore-into-an-independent-installation); after eviction compare both chosen receipts, original note/selection, draft revision, UTC ledger, pauses and obligations. Open, disputed or incomplete periods must withhold results.
