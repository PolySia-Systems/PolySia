# Saved selection review

`GET /api/selection-review?address=0xâ€¦` serves a read-only comparison for the selected trader in the returning researcher's saved workspace. The route takes one wallet address. Python loads the immutable selection and reads one matching trader standing from the existing public SDK/cache. The owner-facing React research route can call this on demand after selecting a saved trader. Use a query key containing both the response version and canonical address, fence stale responses when the selection changes, and render the backend's status, evidence times and action together. No background collection is required.

The [version 1 response schema](selection-review-v1.schema.json) defines the four result states, reasons and next actions. A 200 response contains the baseline even when a temporary public provider error prevents comparison. A 404 means the workspace has no selection for this address. Malformed queries and caller-supplied scope overrides return 400, and a workspace storage failure returns 503.

A comparable observation has the same canonical wallet, Predictions Data API v2 category (overall, sports or esports), provider window and PnL ordinal rank as the saved record. A lower numerical rank is closer to first place. Day, week, month and lifetime retain their provider definitions. The capture records the time PolySia read the standing. A later comparison must be newer than both the saved standing and the instant the trader was saved. The aggregate profile timestamp can include unrelated lifetime statistics and cannot substitute for the standing timestamp.

A changed rank carries a direction and number of places and invites inspection of the saved selection. The result describes two observed standings; it cannot establish a personal reason for saving, sustained performance or copy suitability. A null PnL rank in a returned standing and an absent standing at the lookup boundary have distinct reason codes. Both lack a numerical comparison. Same-response cache hits are healthy waiting. A partial saved detail with fresh rank and a missing profile can still be comparable. A standing without the required scope or observation time cannot establish a rank change.

See the [scoped acceptance evidence](../acceptance.md#requirement-map).

The first save for an address wins. Later saves, reads and reviews preserve the original selection, draft revisions and run configuration. To qualify the route in an isolated installation, run `python -m unittest -v tests.test_selection_review` using `POLYSIA_TEST_DATABASE=1` and the [isolated database environment and mount from CI](../../.github/workflows/ci.yml).

Wire timestamps are RFC 3339 with an explicit timezone, ordinary seconds (00–59) and up to six fractional digits. Comparable rows require a baseline observed by selection time and a later read strictly after selection time. Waiting can reuse the same receipt. Changed rows must have the reported ordinal movement, while other states carry no change. Consumers reject inconsistent receipts before replacing the last confirmed result.

## Research evidence and selection

The [research operation document](../../frontend/contracts/research.openapi.json) describes the private loopback workspace endpoints, exact units, read scope and mutation receipts. A first-party client chooses a family and window, then requests individual panels as needed. A Predictions topic is separate from the instrument family. Overall includes Combos. Each scoped standing carries a server-owned observation reference. Saving passes that reference, wallet, period, family and category. A later receipt for that scope or ten minutes of age requires inspection again. Repeating an already committed save returns the original selection. Labels, notes and visibility are revision-controlled. Hiding a bookmark keeps the first evidence, draft and simulation records. A Predictions draft can reference only a saved Predictions wallet.

Each eligible scoped standing and budget observation is captured as normalized evidence in the workspace database. A SHA-256 reference identifies the exact evidence and source observation clock. Recent research retains at most 512 observations across these short-lived uses. Saved selections keep their own first evidence. A failed capture leaves the standing viewable and prevents the new save or positive budget decision. The independent financial journal owns activation, actual simulated commitments and reconciliation. The research cache uses source-operation keys, a 60-second fresh window, one-hour outage fallback, four concurrent upstream requests and coalescing for identical reads. The shortlist evaluates the explicitly selected wallets in their supplied order, using the existing Shadow book, delay, price tolerance, fee and fixed-entry sizing code.

A client requesting `X-PolySia-Entry-Illustrations: 1` on the shortlist gets an initial full-allowance count and a one-way amount-to-shares illustration for each captured fit. The quote records the executable ask and source time, requested shares, gross, assumed fee, full reservation, minimum and visible ask depth. Depth can limit the actual fill. A missing, stale, rejected or unrecorded quote has no conversion. A saved review retains the server's original explanation, source, time, identity, budget, allowance, policy and observed minimum cost. Its explanation includes the quantities and costs used for that decision. Readers show it verbatim after the transient sample expires. Older receipts can lack detail. A below-minimum requested order fails the market rule. When visible depth falls below the shortlist's separate screening threshold, an otherwise eligible Shadow order may still fill partially.

An independent run report supplies the full-allowance count on its current simulated spendable cash after reservations. Both counts assume that each entry consumes its full allowance, with no returning cash, and respect remaining entry approvals. Pending intentions, pauses, gaps and disputes hold active entries at zero. These cash and approval illustrations assume distinct eligible opportunities with sufficient capture capacity and liquidity. The independent Shadow journal records a cash rejection with the spendable and required simulated USD values at its decision time. Period totals group by the stable reason. These evidence records grant no approval and predict no fills.

### Measured coverage

On 5 December 2026 Helsinki ran the source at `168d633` over the immutable qualified CPython 3.14.10/Polymarket 0.21.0 runtime in a separate PostgreSQL 18.7 namespace. A first weekly PnL board page requested twelve wallets per family. The first wallet's rank and exact PnL matched its separate standing in each family. At `7ac5c40` all three next pages returned twelve more distinct wallets. Reusing the Perps continuation in another window returned 409. At `74d961d` both Sports and Esports produced twelve rows and a matching rank-one topic standing. A Gamma search returned the expected wallet in 282 ms and reused the identical observation in 1.2 ms. This on-demand workload supplied no repeated fresh book requests for which a subscription was justified.

| Wallet evidence | Predictions | Combos | Perps |
| --- | --- | --- | --- |
| Sampled weekly leader | CoffeeDespiser, rank 1 | hydra1248, rank 1 | 0x9f07dc88dc450978e5ddf973f6a0236a7cfbf99a, rank 1 |
| Activity and current positions | 12 activity rows and 15 open outcomes, both continued | 12 lifecycle events and 12 OPEN outcomes, both continued | 100 public fills with continuation. Six open positions with unrealized USD PnL |
| Closed and historical coverage | 12 closed rows and 31 cumulative daily realized PnL points | 12 resolved outcome rows and 31 daily cumulative realized Combo PnL points | Public fills do not establish closed lots. The account PnL/equity history endpoint requires an authenticated account |
| Other observed results | 1,955 markets, 35,729 trades, largest reported win 869794.90669 USDC; a separate queried wallet returned no standing | Combining REDEEMABLE with another status was rejected by the pinned SDK. The open panel requests OPEN and PARTIAL. The resolved panel requests three resolved states | Public quantity/price, traded notional and signed PnL retain distinct units |

The 50 USD total and 5 USD entry shortlist for the observed Predictions leader returned one insufficient-evidence result. Ten activity records did not supply a current eligible buy with matching executable depth. Source rank, historical PnL and recent activity cannot substitute for that evidence.

### Historical feasibility and natural Forward

The bounded historical question was whether a one-minute price history could price the accepted fixed-entry, zero-adverse-deviation policy for a previous participant trade. Two capped ten-row activity reads contained six buys, three sales and a reward for the Predictions leader, and eight buys, a redemption and a deposit for the Combos leader. Both pages continued. One pair shared a source timestamp. The 22-minute historical queries around one trade per wallet returned 22 and 9 samples, respectively, with timestamp, price and resolution only. They lacked the decision-time executable book, minimum and receipt delay. The activity pages also lacked the starting inventory needed for a reliable exit-only reconstruction. A 60-second price bucket cannot establish a 30-second execution opportunity.

Historical Estimate is unavailable for these public inputs. For a known historical price a fee/sizing calculation can establish only a conditional cost. An exact captured book with the relevant clocks supports a single observed fixed-entry calculation. A missing executable book yields insufficient evidence. No historical fills, net-copy performance or provider correction were inferred. No background collection or paid feed was started. Forward Shadow and Recorded Replay retain their existing evidence and qualification boundaries.

A separate real public Forward run used the first-ranked Predictions wallet, an independently committed 27.45 USD budget and 3.15 USD fixed entry, with manual polls and the later-sale exit policy. The 110.34-second window contained twelve completed polls. Source activity arriving after start totaled zero. The run closed entries with zero reserves, commitments, exposure, receivables or pending intent. This sample establishes the observed waiting path. A natural eligible entry, later sale and attributable provider correction remain unverified.

The retained journal projection lists each poll as UTC epoch milliseconds, observed count and clipping flag.

```json
{
  "candidate": "7ac5c40",
  "run": "54304a65-db32-4934-83a5-0ee58b5f7755",
  "draft_id": "7e4fb641-4438-49d0-9407-f953d04945b7",
  "draft_revision": 1,
  "leader": "0x629c2844d5c0e36774a67fe10dcd43ca31a76c01",
  "budget_usd": "27.45",
  "entry_usd": "3.15",
  "policy": "exit_on_later_sale",
  "activated_ms": 1796465797623,
  "polls": [
    [
      1796465798610,
      0,
      false
    ],
    [
      1796465807826,
      0,
      false
    ],
    [
      1796465817905,
      0,
      false
    ],
    [
      1796465828024,
      0,
      false
    ],
    [
      1796465838052,
      0,
      false
    ],
    [
      1796465847841,
      0,
      false
    ],
    [
      1796465857950,
      0,
      false
    ],
    [
      1796465868197,
      0,
      false
    ],
    [
      1796465878018,
      0,
      false
    ],
    [
      1796465888033,
      0,
      false
    ],
    [
      1796465897909,
      0,
      false
    ],
    [
      1796465907904,
      0,
      false
    ]
  ],
  "paused_ms": 1796465907951,
  "cash": "27.45",
  "reserve": "0",
  "gap": false,
  "supervised": false,
  "pending": null,
  "lots": {},
  "receivables": []
}
```

### Reproduction and recovery

Use a fresh nontrading PostgreSQL 18 workspace on the qualified host. Enable the database test variables only in that isolated workspace. The following commands run inside its locked application container with the tests mounted. Provider reads require network only for live coverage.

```sh
python -m polysia.foundation
python -m unittest -v tests.test_research_decisions tests.test_discovery tests.test_selection_review tests.test_explore tests.test_wallet_identity tests.test_wallet_positions tests.test_watch_overview
POLYSIA_SHADOW_TEST_DB=1 python -m tests.seed_joint_ui
```

The controlled budget cases cover affordability, thin depth, the assumed fee, stale/future timing, an adverse price, capture loss and invalid budgets. The persistence cases cover foreign/expired receipts, deduplication, CAS conflicts, a hidden bookmark with a linked draft and a second instrument for the same wallet. The installed browser contract check in `tests/browser/research-workspace-contract.spec.js` exercises the populated workspace response through its generated Ajv guard.

For the current-format restore at `7ac5c40`, the affected research rows held a selection and note, settings, one 27.45/3.15 draft, five standing observations and a budget receipt. In the isolated QA app, `python -m polysia.backup` produced 19,386 bytes with SHA-256 `98e852f4e77f5643a189b5fbe6cd8d99d97e676bd9d21267d6228094c15a7ae1`. On Helsinki, `python3 tools/maintenance.py restore <private-archive> --sha256 <receipt>` created a separate database-only project. A fresh process read back schema 5 ready, both amounts, the same draft ID, note, dark appearance, Asia/Tehran display zone and all six observations. The restore returned zero supervised runs. The disposable restore project was removed after verification.

A deliberate budget choice binds the server-owned shortlist observation to its saved Predictions address. The workspace returns the first and most recent chosen decision, its observation time, budget, entry allowance, exit policy, reason and observed minimum when available. They survive short-lived observation eviction and remain available after hiding a bookmark. Run links use the activated draft identity, revision and leader recorded in each run. A selected UTC interval uses the independent report ledger, counting orders that recorded fills, unfilled decisions and skipped reasons. Its result excludes allocated capital and requires reconciled, settled boundaries without open shares, pending intents, unresolved settlement or missing required cash evidence.

On 5 December 2026 source `9972a6a` passed 39 tests in 15.803 seconds with `python -m unittest -q tests.test_research_decisions tests.test_discovery tests.test_selection_review tests.test_shadow_cycle` on Helsinki in a separate schema-5 workspace. The settled simulation returned 5.96 USD after the 20 USD allocation and 0.04 USD fee. Windows opening or closing with unmarked holdings returned an unavailable result. After evicting both short-lived budget observations, a fresh PostgreSQL 18.7 restore recovered the first 3.15 USD and most recent 5.00 USD chosen entries, the 27.45 USD budget and revision-1 draft link. The restored date report showed 0.00 USD simulated result for the explicitly idle fixture, with zero filled or unfilled orders. Backup SHA-256 `77bd822711f83428c1c921f8509497329401b5aa0c7189587780faf8d4604a15`, 200,239 bytes. Only the restored database ran. The run was paused and unsupervised. Both disposable database projects were removed after readback.
