# Product interaction requirements

[DESIGN](../DESIGN.md) defines the visual language; these are observable interaction requirements. [Architecture](architecture.md#workspace-api-contracts) owns money, state, limits and authorization; [acceptance](acceptance.md#interface-qualification) records scoped evidence. Owner, independent, human and automated verdicts are distinct.

## Visual language

| Quality | Required behavior |
| --- | --- |
| Clarity | Plain English, consistent visible names/actions; accessible names include visible words. Only familiar low-risk named icons, decorative silent, never color/hover/position/gesture alone. Subject, exact amount/unit, state/risk/safe action together; explain unfamiliar terms and failure cause/protection/next step. Technical detail on demand; no simulated progress. Typed state drives words/icons, never parse prose. |
| Composition | Shared type, whitespace, tabular figures, semantic tokens, restrained brand and redundant status. Stack supporting values before breaking figure; remove decoration before shrinking type. One Sidebar/compact rail/labelled phone Sheet; scope, selection and actions with active task. [Owner](architecture.md#composable-ui-architecture). |
| Identity and focus | First choice verified identity; visible mark beyond tint; reorder never retargets, disappearance withholds dependent actions. Preserve page, draft, focus and disclosure. Modified links clean new tab, Back to visible origin. Leaving page incl. dialog hides it from visibility/access/shortcuts; test Operations return with interrupted edit, zero effects and exact focus. Delayed response must not shift intended action. |
| Inspection and error | Single disclosure standing/profile, opening no request; limits, attribution, comparison, exact evidence, Builder/error recovery available closed. Empty directory/page, no local matches, failed read/missing provider time distinct. Failed next page preserves matching facts+timestamp, one scoped retry, clear filter/focus. |
| Monitor and commands | Pause display only, anchor inspected UTC record, announce new activity once, resume latest verified; static report show newer only. Wallet filters rows, keep Live state/commitments/unresolved count/permitted action, original-order path. Navigation never sends/retargets/revives review; lost scope hides private evidence, matching readback confirms effect, pause/stop not closure. |
| Feedback | Retain chosen wallet in Copy settings/assessment, new comparison separate. Brief status Alert, receipts/details/actions outside announcement. Conflict labels/effective differences. Improve shared patterns on ordinary/adverse examples with same limitations/recovery. |

### Shadow decision

Separate saved strategies even same wallet/name/revision/terms; full draft reference and distinct Item actions through edit/review/recovery. Reflow proposed/saved terms and exact figures. At 1280 × 720 retain draft, debit limit and Preview on edited timing. Editing Shared proposal returns focus to enabled review and preserves members/source.

Builder → linked Independent Shadow: saved revision, unfinished edit and frozen run distinct; full run ID, simulated available USD and limiting rule at heading/period. Trace skip/reservation to event, clock, evidence and cash effect; stable selected event; Back restores change/focus. Save inactive; create/find run does not monitor; interruption distinguishes verified state vs command attribution. Same evidence reading order on phone. Shared creation shows monitoring plus both entry permissions; identify first observation. Partial execution leads with filled/requested quantities, canceled remainder, fees, cash effect and remaining exposure. Live review shows actual authority/account and doesn't affect Shadow; changed/removed revision invalidates review.

### Account decision

Wallets public watch != access. Show simulation mode, trading wallet, available pUSD, BUY cash, SELL units per asset, unresolved coverage together. Missing history preserves verified positions/balances; identity conflict or lost access masks private facts. Offer precise next action for pending/paused/rejected/revoked access; show remaining obligations after revocation. Same record on desktop/phone and after interruption. Check four ordinary orders on 1280 × 720, decisions at 390 × 844, complete 12,345,678,901,233.723456 pUSD on one line at 1024. Shared tables, exact held/committed asset ID and clock; colliding IDs, missing rows, larger pages, removal, keyboard return and doubled text.

### Reviewing a copy rule

[Copy size](../frontend/src/features/builder/ui/copy-size.tsx) uses [same modeled pricing](../polysia/preview.py) as Shadow. Representative control: 50% × 9 vs 11 leader shares, price 0.50 USD, minimum five shares, 5 USD ceiling. Targets 4.50 and 5.50 shares; valid skip zero debit; qualifying debit 2.777500 simulated USD incl. 0.027500 fee. The smaller hypothetical cost is not payment. Keep gross, target, fee, partial/skip, all-in cap, reason and monitoring consequence; never infer zero from missing. Valid preview precedes save; [activation review](../frontend/src/features/builder/ui/activation.tsx) retains original wallet/draft/revision/mode on other revision arrival. [Installed test](../frontend/tests/shadow.installed.spec.ts) rejects a swap even if wording remains.

### Required check

Choose the check by what the user could see, misunderstand or do. Apply Q01/A10 to the affected scope. Reuse evidence only where inputs, behavior and conditions still match.

**Local presentation only.** For an isolated typo or spacing fix, inspect the rendered result at phone and desktop widths. Verify visible and accessible text, fit, contrast and the affected task. Run the relevant checks. Stop there if meaning, identity, amounts, units, risk, authority, behavior, accessibility and shared components are unchanged. No scorecard, second consumer, specialist or extra sign-off is due solely for that edit.

**Full check.** Use this for any other UI change, uncertain impact and release qualification. Even one word can change a trading action or unit. Exercise the affected tasks from normal entry on desktop and phone in Repository check. Verify visible and accessible labels, current location, requests, effects, refusals, integrity and recovery.

Check first usable frame after intent **before test scroll/focus**, ordinary & scrolled position, subject/effect or unknown/unit/reason/continuing risk/safe action together. Measure obstruction. Explicit view changes may focus the target once. Passive updates retain input/caret/reading position. Exercise keyboard and touch, a valid and a deficient case, and a second actual consumer for shared changes. Reject hidden phone labels, false success, heading-only content.

Bind each [destination](../frontend/src/app/destinations.ts) to [populated installed task](../frontend/tests/destinations.ts), including empty/access checks, both shared modes, secondary decisions, returns, focus and changed open views. When replacing a component, retire exclusive handlers, styles, assets, dependencies, examples and consumers. Verify the owner, valid recomposition and installed files and hashes against the same clean build before substitutions.

For each affected decision at 1280 × 720 and 390 × 844 assess both members of each pair:

| Quality | Checks |
| --- | --- |
| Identity | Subject · authority |
| Outcome | Emphasis · meaning |
| Precision | Associated units · actual effect |
| Comparison | Alignment · visible difference |
| Risk | Limit · continuing exposure/uncertainty |
| Decision | Safe next action · separate higher authority |
| Language | Clear labels · subordinate references |
| Hierarchy | Related facts · reading path |
| Consistency | Shared style · redundant cues |
| Fit | Initial viewport · retained association at large text |

For the full check require at least 19/20 on each layout, all mandatory checks, no unverified score, reproducible reason for deductions. Record each result. [Q01/A10 evidence](acceptance.md#interface-qualification), independent review, newcomer understanding and owner visual approval remain separate. Local checks cannot close these gates.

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

State the fixed allowance or the variable ceiling at the decision. Zero full allowances does not settle variable affordability. For an actual shortage, show available and required simulated USD together from that same decision. Keep a reason-only observation as recorded. Tell the user when a read is interrupted even if the entry switch was not paused. A dated comparison shows the exact proposed UTC dates and their clock source before the request. Retry the same interval. Keep valid daily facts visible across incomplete windows.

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
| UX33 | Required. Settings → Appearance → Table spacing offers Auto (default and reset), Standard and Compact. Preserve a revisioned viewer choice separately from effective fit. Show any safety override and why. Use host space and field priorities, never data churn. Auto preserves ample Standard spacing and recovers useful rows under constraint. Verify isolation, legibility, keyboard, touch, reset, interrupted readback, conflicts, no automatic writes or extra reads and no strategy effects. |
| UX34 | Complete critical tasks with a keyboard, visible focus and reliable return. Verify safe Escape and preservation of dirty edits. Custom shortcuts are optional. |
| UX35 | A command palette is optional for a demonstrated navigation task. Test canonical action identity, focus return and absence of implicit financial actions. |

## Receipt and failure controls

Use [wire and receipt owner](architecture.md#workspace-api-contracts) for exact identities and version fences. Verify actual UI outcomes:
- Bounded cancellation and HTTP/shape rejection; retain attributable last-valid data, ignore late/out-of-scope responses; uncertain mutation original readback before retry.
- Research family/period/category/sort/cursor/address/receipt and clock scope; stable selections, compare matching observations, retain exact distance/direction or missing reason. Requested budget/entry vs actual fit, no implicit save/trade/reserve.
- Save exact ID, next revision, full wallet/name/policy/budget/allowance/preview; test superseding revision, unknown commit and duplicate activation; retain typed/confirmed values until explicit conflict resolution.
- Wallet/position scope, cursor/page uniqueness/progress, more/next, observation and stale/unavailable. Reject different wallet; bind runs/accounts to exact mode/version/members/terms/limits; keep pending/pause/unsupervised/restore/dispute/slot constraints, server authority.
- Exact staged release, unknown/staged/done, interrupted readback; backup bytes/SHA-256/transfer limits before complete claim.
- Signed decimal strings/scales preserved, missing not zero: exercise `-0.00000001`, `0.00`, `null`, `90071992547409931234.0100`. Fractional UTC and requested IANA timezone; `2026-12-10T20:00:00.001002+03:30` = `16:30:00.001002 UTC`; chart geometry may approximate, exact evidence available.

## Qualification

For release qualification run the same real task on desktop and phone for each offered flow. Cover public discovery, saved research, inactive drafts, wallet evidence, independent Shadow, shared Forward, Replay and authorized operations. Check keyboard, touch, visible focus, contrast, recovery and retained input. Require at least 44 CSS pixels for ordinary targets and WCAG 2.2 AA for critical flows. Test charts, focus and financial states in each offered light, dark and system mode.

Independently review rendered financial scenarios against Q01 and A10. Record required human observations separately. Obtain owner approval before installation or propagation. Reuse headless evidence only for verified unchanged server guarantees.
