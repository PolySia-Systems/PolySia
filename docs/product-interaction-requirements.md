# Product interaction requirements

Graphical qualification is open. The [Master Plan](../POLYSIA_MASTER_PLAN.md) owns product and quality gates. The [acceptance index](acceptance.md) records qualified core evidence by revision. Financial decisions, state, limits and authorization come from the [API contracts and their producers](architecture.md#workspace-api-contracts). Core evidence covers only the server behavior it exercises.

## Identity, discovery and continuity

| ID | Required outcome and due interaction evidence |
| --- | --- |
| UX01 | Expose the complete verified address for selection and copying. Check malformed identity, copy confirmation and a usable fallback when copying fails. |
| UX02 | Open an official provider profile only for its attributable, verified identity. Check matching and unavailable destinations. |
| UX03 | Offer a chain explorer only when the chain and address are verified. Check stale, unsupported and unrelated evidence. |
| UX04 | Keep notes private, retain typed and confirmed versions through revision conflict, and read back durable state. Verify recovery and exclusion from diagnostics and public export. |
| UX05 | Bind related actions to the exact visible wallet, selection and scope. Check rapid retargeting and narrow-screen access without implicit writes. |
| UX06 | Handle supported names, handles, approved HTTPS profile URLs and addresses. Keep ambiguous matches distinct, and exercise invalid input and fixed provider destinations. |
| UX07 | Recent history is deferred. If selected, make recording deliberate and test bounded scope, deduplication and clear actions without affecting bookmarks. |
| UX08 | Create one deliberate bookmark per family and address. Verify existing, hidden, restored and unsaved records and same-name drafts without duplicate writes. |
| UX09 | External account onboarding is outside this scope. Any later onboarding requires separate authorization and eligibility, destination and consent checks. Public use stays independent. |
| UX10 | Remove each provider filter independently and expose the effective scope. Verify remaining filters and keyboard and touch access. |
| UX11 | Reset to the supported family, category and sort defaults and saved period while retaining compatible selections and all durable records. Verify incompatible selections are explained. |
| UX12 | Distinguish no result, missing, stale and failed data. Confirm retries preserve input, scope and last verified evidence without widening risk. |
| UX13 | Distinguish loaded distinct identities, provider total and browse limit. Test overlapping pages and unknown totals. |
| UX14 | Alternate or random discovery is optional. If selected, verify the population and empty and single-item cases. |
| UX15 | Return to the exact originating scope, including a later page, and restore useful focus. Exercise reordered results and a vanished origin row. |
| UX16 | Column controls are optional. If selected, verify hide, reset and reorder preserve rank, selection, units and accessibility. |
| UX17 | Research export is optional. If selected, verify subset, scope, coverage, source, times and exclusion of private notes. Preserve supported run and period evidence exports. |

## Trader and market evidence

| ID | Required outcome and due interaction evidence |
| --- | --- |
| UX18 | Retain the latest attributable observed event, its source clock, age, type and coverage. Exercise tied, future, undated and cached evidence. |
| UX19 | Daily PnL is optional and requires verified consecutive boundaries, timezone, coverage and realization or cash-flow basis. Keep marked ranking change distinct from cumulative realized PnL. |
| UX20 | Classify public opening, increases, reductions or closures only with sufficient starting inventory and attributable transitions. Exercise partial and unknown history if offered. |
| UX21 | Offer a win rate only with a qualified population, denominator and weighting. Exercise resolved and unresolved outcomes and small samples if offered. |
| UX22 | Bind market inspection to the matching condition, outcome token and slug, and verify return to the original position. |
| UX23 | Preserve complete resolution rules, observation time, scheduled end and reported closure. Require separate evidence for redeemability. |
| UX24 | Position age is optional and requires attributable opening or lot evidence with disclosed coverage. A current snapshot provides its own observation time. |

## Strategy, simulation and operations

| ID | Required outcome and due interaction evidence |
| --- | --- |
| UX25 | Show authoritative cash, reservations, admission limits and fixed-allowance assumptions. Verify current and historical insufficient-cash cases. |
| UX26 | Show server-owned shares, price, fees, minimum, depth and rounding. Withhold an unsupported conversion and exercise stale, adverse and incomplete quotes. |
| UX27 | Distinguish potential payout from fee-adjusted result, and receivable from spendable cash. Verify unknown remaining basis, unsettled and disputed outcomes withhold actionable payout. |
| UX28 | Match leader and follower prices to the exact outcome, times, depth and threshold. Separate the book spread from the adverse price difference and verify one-sided evidence. |
| UX29 | Show before/after budget, allowance and policy, and bind to the exact draft and run revisions. Exercise conflict, dirty close, explicit discard and lost acknowledgement. Saving remains inactive until separate explicit activation. |
| UX30 | Preserve the observed value, source time and threshold that governed a past decision. Verify the decision survives newer observations and cache eviction. |
| UX31 | Bind the selected run and exact UTC interval to the scoped skipped journal, including sequence and evidence. Verify export integrity and preserve the last verified export through malformed results. |
| UX32 | Verify worker and running revision and distinguish idle, stopped, delayed and telemetry unavailable. Check collection loss and restart. Status and navigation confer no supervision authority. |
| UX33 | Density controls are optional. If selected, verify legibility, keyboard and touch access, reset and absence of data or strategy effects. |
| UX34 | Complete critical tasks with a keyboard, visible focus and reliable return. Verify safe Escape and preservation of dirty edits. Custom shortcuts are optional. |
| UX35 | A command palette is optional for a demonstrated navigation task. Test canonical action identity, focus return and absence of implicit financial actions. |

## Receipt and failure controls

- Bound requests and support cancellation. Validate HTTP status and JSON shape, retain attributable last-valid data, and ignore late, cancelled or out-of-scope responses. Read back an uncertain mutation using its exact identity before deciding whether a retry is safe.
- Bind public research to the requested family, period, category, sort, cursor, address and observation receipt. Keep selection stable. Compare savings and later standings only when scopes and source clocks match. Preserve the reason for missing comparison and exact distance and direction. Keep requested budget and entry amounts distinct from observed evidence and verified fit. Research reads never implicitly save, trade or reserve.
- Confirm draft ID, next revision, full wallet, name, policy, budget, allowance and exact preview before reporting a save. Test a superseding revision, unknown commit and duplicate activation. Keep typed and confirmed values available until the user deliberately resolves a conflict.
- Check wallet and position identity, cursor and page scope, uniqueness and forward progress, more/next consistency, source time and stale versus unavailable evidence. Reject data belonging to another wallet.
- Bind runs and shared accounts to the exact mode, version, members, saved revisions and limits. Preserve pending, paused, unsupervised, restore-hold, dispute and reader-slot constraints. Use the server's admission and spending authority.
- Before a staged release action, verify the exact release and distinguish unknown, staged and completed states. Read back interrupted requests before retrying. Verify backup byte count, SHA-256 and transfer limits before claiming a complete archive.
- Preserve exact signed decimal strings and scales, and distinguish missing from zero. Exercise `-0.00000001`, `0.00`, `null` and `90071992547409931234.0100`. Preserve fractional UTC and honor the requested IANA timezone. `2026-12-10T20:00:00.001002+03:30` is `16:30:00.001002 UTC`. Chart geometry may project numbers while exact evidence stays available.

## Qualification

Exercise real public discovery, saved research, inactive drafts, wallet evidence, independent Shadow, shared Forward and Replay, and authorized operations as offered. Verify the same genuine task at desktop and phone sizes, including keyboard and touch, visible focus, meaningful contrast, error recovery and preservation of user input. Ordinary controls require a target of at least 44 CSS pixels. Apply WCAG 2.2 AA to critical flows. Verify offered light, dark and system modes independently, including charts, focus and financial states.

Use representative financial evidence, independently review actual rendered behavior against Q01 and A10, and record due human observations separately. Obtain owner approval before installing or propagating the new graphical release. Headless checks carry forward only for the unchanged server guarantees their evidence verifies.
