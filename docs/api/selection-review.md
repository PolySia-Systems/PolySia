# Saved selection review
`GET /api/selection-review?address=0x…` compares one immutable saved selection with one public standing from the SDK or cache. Read it on demand as an authorized client. Key queries by response version and canonical address, fence stale replies after a selection change and display the returned status, evidence times and action together.

The [v1 schema](../../contracts/selection-review-v1.schema.json) defines four states with reasons and next actions. A 200 preserves the baseline even during temporary provider failure. Missing selection returns 404, malformed queries or scope overrides 400, storage failure 503.

Compare the same canonical wallet, Predictions Data API v2 category (overall, sports or esports), provider window and ordinal PnL rank. Lower ranks are better. Use provider definitions for day, week, month and lifetime. Use the standing read time. Profile timestamps can reflect unrelated lifetime statistics.

Show direction and places moved with a link to inspect the selection. Two standings cannot explain why the user saved it, establish sustained performance or imply copy suitability. A null PnL rank and an absent standing have distinct reason codes. Neither permits numerical comparison. A cache hit on the same response means waiting. A fresh scoped rank can qualify without a profile. Missing scope or observation time prevents comparison.

See the [scoped acceptance evidence](../acceptance.md#requirement-map).

The first save for a Predictions address preserves its original selection. Later saves, reads and reviews leave the original evidence, draft revisions and run configuration intact. [Isolated qualification](#reproduction-and-recovery)

Use RFC 3339 with an explicit zone, seconds 00–59 and up to six fractional digits. Require baseline time ≤ selection time < later read time for comparison. Waiting may reuse the receipt. Only changed rows carry movement, which must match both ranks exactly. Reject any inconsistent receipt before replacing the last confirmed result.

## Compatible Predictions reads

The loopback API still supports `GET /api/leaderboard?period=week` and `GET /api/trader?address=0x…&period=week`. Both default to the weekly overall Predictions window. The board accepts its issued `cursor`. New clients can read the same page through `GET /api/explore-board?family=predictions&period=week&sort=pnl`, which also reports the scope and units.

The trader response combines a PnL standing and lifetime profile statistics. An unavailable source can leave a partial result. A missing rank or count stays null and a measured zero stays zero. When neither source supplies evidence, the response is 404 for confirmed absence or 503 if a read failed. New clients can request `explore-wallet` and the `statistics` panel of `explore-detail` independently. Only the scoped standing supplies a reference for saving a new selection.

Clients that need market rules request `X-PolySia-Position-Identity: 1` on the Predictions positions panel. An older response can omit identity fields. A null market identity means the lookup is unavailable. Use the returned identity as a unit. The V2 lookup checks the outcome position ID, while earlier markets use the token ID.

## Research evidence and selection

The latest attributable example keeps its own time and event. Count every observed buy in the sample window for recency. An additional buy without an event supplies only its time in `unattributed_buy_at`. Never infer a single event from incomplete identities or cash from ambiguous trades. Preserve saved findings as dated evidence.

The dated Independent reader validates the exact journal prefix before publishing its daily evidence with the report. The raw download is unchanged. The retained projection does not depend on a second cached ledger. A poll cannot cancel an entry hold. A resume affects future intervals only. Only distinct subjects with identical frozen terms and UTC bounds support a comparative view. Require both measures for a comparative sort. Keep individual values and explain inactive preferences in original order.

Use the [loopback contract](../../contracts/polysia.openapi.json) for units, scope and receipts. Choose family and window, then load panels on demand. Predictions topics differ from instrument families. Overall includes Combos.

Save with the server observation ID, wallet, period, family and category. Reinspect after ten minutes or a newer receipt for the same scope. A repeated committed save returns the original. Labels, notes and visibility require revisions. Hiding keeps first evidence, drafts and simulations. Predictions drafts require saved Predictions wallets.

Store normalized standing and budget facts in the workspace with a SHA-256 ID covering scope and observation time. Recent research shares 512 slots. Saved selections retain first evidence separately. Failed capture allows viewing but blocks a new save or positive budget decision. Only the independent financial journal records activation, simulated commitments and reconciliation.

Cache by source operation for 60 seconds with one-hour outage fallback. Coalesce identical reads and limit upstream concurrency to four. Evaluate selected wallets in order using Shadow book, delay, price tolerance, fee and fixed-entry sizing rules.

Request `X-PolySia-Entry-Illustrations: 1` for the initial full-allowance count and one-way amount-to-shares illustrations. Only captured fits include a conversion. Missing, stale, rejected or unrecorded quotes cannot supply one.

- Check executable ask, source time, requested shares, gross, assumed fee, full reservation, minimum and visible ask depth against `x-shadow-entry` precision and fee rules.
- Below-minimum orders fail the market rule. Depth can still allow a partial Shadow fill below the separate shortlist screening threshold.
- Show the original explanation after expiry. Distinguish an absent quote from a retained historical quote.

Independent runs count full allowances from spendable simulated cash after reservations. Both counts assume full use, no returns, distinct eligible opportunities, adequate capture capacity and liquidity. Respect remaining approvals. Pending intents, pauses, gaps and disputes hold active entries at zero. Counts grant no approval and predict no fills.

The independent Shadow journal records spendable and required simulated USD when cash is insufficient. Period totals group by stable reason.

Choosing a budget binds the server observation to the saved Predictions address. First and latest choices retain the decision, clock, sample, budget, allowance, exit policy, reason, original wording, observed minimum when available and historical quote for fits. Both survive eviction and hiding.

Link runs by activated draft identity, revision and leader. Use the independent UTC ledger to count filled orders, unfilled decisions and skipped reasons. Exclude allocated capital. Report a result only across reconciled, settled boundaries with complete cash evidence, no open shares, pending intents or unresolved settlement.

### Measured coverage

The sampled weekly boards returned twelve distinct wallets on each of the first two pages for Predictions, Combos and Perps. Perps rejected reuse of its continuation in another window. Predictions Sports and Esports standings matched their rank-one rows. The sampled 50 USD budget and 5 USD entry for the Predictions leader had insufficient current buy and executable-depth evidence. Perps public fills lacked reconstructed closed lots and authenticated equity history.

### Historical feasibility and natural Forward

The bounded historical price samples had timestamp, price and resolution only. A 60-second bucket lacks the clock and executable depth needed to qualify a 30-second opportunity. The activity pages also lacked the starting inventory needed for a reliable exit-only reconstruction. A known historical price supports a conditional fee and sizing calculation. An exact captured book with the relevant clocks supports a single observed fixed-entry calculation. A missing executable book yields insufficient evidence.

A separate 110.34-second public observation used twelve manual polls of an independent Shadow run. The sample exercised waiting with zero eligible entries or obligations. A natural eligible entry and exit, longer cadence and an attributable provider correction remain unverified. Shared Forward and Recorded Replay have separate evidence and qualification limits.

### Reproduction and recovery

Use a fresh nontrading PostgreSQL 19 project on the qualified host. Prepare the derivative image from the exact installed app, stop its isolated worker and verify the project and revision. The [required check](../../.github/workflows/ci.yml) and [fixture Compose override](../../tests/ci.compose.yaml) own the test environment, network isolation, test flags and mount. Run the affected backend cases through that fixture boundary.

```sh
docker compose -f compose.yaml -f tests/ci.compose.yaml run --rm --no-deps -T app \
  python -m unittest -v tests.test_research_decisions tests.test_discovery tests.test_selection_review tests.test_explore tests.test_wallet_identity tests.test_wallet_positions tests.test_watch_overview
```

The cases cover affordability, thin depth, fees, stale/future clocks, adverse prices, capture loss, invalid budgets, foreign/expired receipts, deduplication, revision conflicts, hidden bookmarks linked to drafts and separate instruments for one wallet. Follow the [required check](../../.github/workflows/ci.yml) for the installed backend fixture setup.

For archive recovery, follow the [operator restore procedure](../recovery.md#restore-into-an-independent-installation). In a compatible fixture, verify both chosen receipts after source observations are evicted and read back the original selection, note, draft revision, linked UTC report, paused state and outstanding obligations before any release. The prior fixture recovered the first 3.15 USD and latest 5.00 USD chosen entries on a 27.45 USD budget. Its settled example returned 5.96 USD after fees. Open, disputed or incomplete intervals withheld a result.
