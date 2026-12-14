# Saved selection review
`GET /api/selection-review?address=0x…` serves a read-only comparison for the selected trader in the returning researcher's saved workspace. The route takes one wallet address. Python loads the immutable selection and reads one matching trader standing from the existing public SDK/cache. An authorized consumer requests this comparison on demand for the selected saved trader. Use a query key containing both the response version and canonical address, fence stale responses when the selection changes, and render the backend's status, evidence times and action together. No background collection is required.

The [version 1 response schema](selection-review-v1.schema.json) defines the four result states, reasons and next actions. A 200 response contains the baseline even when a temporary public provider error prevents comparison. A 404 means the workspace has no selection for this address. Malformed queries and caller-supplied scope overrides return 400, and a workspace storage failure returns 503.

A comparable observation has the same canonical wallet, Predictions Data API v2 category (overall, sports or esports), provider window and PnL ordinal rank as the saved record. A lower numerical rank is closer to first place. Day, week, month and lifetime retain their provider definitions. The capture records the time PolySia read the standing. A later comparison must be newer than both the saved standing and the instant the trader was saved. The aggregate profile timestamp can include unrelated lifetime statistics and cannot substitute for the standing timestamp.

A changed rank carries a direction and number of places and invites inspection of the saved selection. The result describes two observed standings; it cannot establish a personal reason for saving, sustained performance or copy suitability. A null PnL rank in a returned standing and an absent standing at the lookup boundary have distinct reason codes. Both lack a numerical comparison. Same-response cache hits are healthy waiting. A partial saved detail with fresh rank and a missing profile can still be comparable. A standing without the required scope or observation time cannot establish a rank change.

See the [scoped acceptance evidence](../acceptance.md#requirement-map).

The first save for a Predictions address preserves its original selection. Later saves, reads and reviews leave the original evidence, draft revisions and run configuration intact. [Isolated qualification](#reproduction-and-recovery)

Wire timestamps are RFC 3339 with an explicit timezone, ordinary seconds (00–59) and up to six fractional digits. Comparable rows require a baseline observed by selection time and a later read strictly after selection time. Waiting can reuse the same receipt. Changed rows must have the reported ordinal movement, while other states carry no change. Consumers reject inconsistent receipts before replacing the last confirmed result.

## Compatible Predictions reads

The loopback API still supports `GET /api/leaderboard?period=week` and `GET /api/trader?address=0x…&period=week`. Both default to the weekly overall Predictions window. The board accepts its issued `cursor`. New clients can read the same page through `GET /api/explore-board?family=predictions&period=week&sort=pnl`, which also reports the scope and units.

The trader response combines a PnL standing and lifetime profile statistics. An unavailable source can leave a partial result. A missing rank or count stays null and a measured zero stays zero. When neither source supplies evidence, the response is 404 for confirmed absence or 503 if a read failed. New clients can request `explore-wallet` and the `statistics` panel of `explore-detail` independently. Only the scoped standing supplies a reference for saving a new selection.

Clients that need market rules request `X-PolySia-Position-Identity: 1` on the Predictions positions panel. An older response can omit identity fields. A null market identity means the lookup is unavailable. Use the returned identity as a unit. The V2 lookup checks the outcome position ID, while earlier markets use the token ID.

## Research evidence and selection

The [research operation document](../../contracts/polysia.openapi.json) describes the private loopback workspace endpoints, exact units, read scope and mutation receipts. A first-party client chooses a family and window, then requests individual panels as needed. A Predictions topic is separate from the instrument family. Overall includes Combos. Each scoped standing carries a server-owned observation reference. Saving passes that reference, wallet, period, family and category. A later receipt for that scope or ten minutes of age requires inspection again. Repeating an already committed save returns the original selection. Labels, notes and visibility are revision-controlled. Hiding a bookmark keeps the first evidence, draft and simulation records. A Predictions draft can reference only a saved Predictions wallet.

Each eligible scoped standing and budget observation is captured as normalized evidence in the workspace database. A SHA-256 reference identifies the exact evidence and source observation clock. Recent research retains at most 512 observations across these short-lived uses. Saved selections keep their own first evidence. A failed capture leaves the standing viewable and prevents the new save or positive budget decision. The independent financial journal owns activation, actual simulated commitments and reconciliation. The research cache uses source-operation keys, a 60-second fresh window, one-hour outage fallback, four concurrent upstream requests and coalescing for identical reads. The shortlist evaluates the explicitly selected wallets in their supplied order, using the existing Shadow book, delay, price tolerance, fee and fixed-entry sizing code.

A client requesting `X-PolySia-Entry-Illustrations: 1` on the shortlist gets an initial full-allowance count and a one-way amount-to-shares illustration for each captured fit. The quote records the executable ask and source time, requested shares, gross, assumed fee, full reservation, minimum and visible ask depth. Depth can limit the actual fill. A missing, stale, rejected or unrecorded quote has no conversion. The first and latest chosen reviews retain the decision, clock, sample, budget, allowance, policy, minimum cost and original explanation. A fit includes its historical entry quote. Readers distinguish an absent quote from a retained one and show the original explanation after the live sample expires. The OpenAPI entry publishes the fee and precision rules in `x-shadow-entry` for independent checks. A below-minimum requested order fails the market rule. When visible depth falls below the shortlist's separate screening threshold, an otherwise eligible Shadow order may still fill partially.

An independent run report supplies the full-allowance count on its current simulated spendable cash after reservations. Both counts assume that each entry consumes its full allowance, with no returning cash, and respect remaining entry approvals. Pending intentions, pauses, gaps and disputes hold active entries at zero. These cash and approval illustrations assume distinct eligible opportunities with sufficient capture capacity and liquidity. The independent Shadow journal records a cash rejection with the spendable and required simulated USD values at its decision time. Period totals group by the stable reason. These evidence records grant no approval and predict no fills.



A deliberate budget choice binds the server-owned shortlist observation to its saved Predictions address. The workspace returns the first and most recent chosen decision, its observation time, budget, entry allowance, exit policy, reason and observed minimum when available. They survive short-lived observation eviction and remain available after hiding a bookmark. Run links use the activated draft identity, revision and leader recorded in each run. A selected UTC interval uses the independent report ledger, counting orders that recorded fills, unfilled decisions and skipped reasons. Its result excludes allocated capital and requires reconciled, settled boundaries without open shares, pending intents, unresolved settlement or missing required cash evidence.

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
