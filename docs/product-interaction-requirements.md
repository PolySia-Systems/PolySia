# Product interaction requirements

[DESIGN](../DESIGN.md) owns visual language; [architecture](architecture.md#workspace-api-contracts) owns money, state, limits and authorization; [acceptance](acceptance.md#interface-qualification) owns evidence. Human, independent, owner and automated verdicts are distinct. These are observable requirements, not implementation instructions.

## Visual language

| Quality | Required behavior |
| --- | --- |
| Clarity | Plain English, consistent names/actions, accessible names contain visible words. Familiar low-risk icons only, decorative silent, never color/hover/position/gesture alone. Subject, exact amount/unit, state/risk/safe action together. Explain unfamiliar terms, failure cause/protection/next step. Technical detail on demand; typed state drives cues, never prose parsing or fake progress. |
| Composition | Shared type, whitespace, tabular figures, semantic tokens, restrained brand and redundant status. Stack supporting values before breaking figures, remove decoration before shrinking type. Apply the [shared layout](../DESIGN.md#layout). Keep active scope, selection and actions together. [Owner](architecture.md#composable-ui-architecture). |
| Identity and focus | First choice verified identity; visible mark beyond tint. Reorder never retargets; disappearance withholds dependent actions. Retain page, draft, focus and disclosure. Modified links open clean tab; Back restores origin. Inactive page/dialog hidden from visibility/access/shortcuts. Test Operations return with interrupted edit, zero effects and exact focus; delayed reply cannot shift action. |
| Inspection and error | Single standing/profile disclosure; opening makes no request. Limits, attribution, comparison, exact evidence, Builder/error recovery available closed. Distinguish empty directory/page, no local matches, failed read/missing provider time. Failed next page preserves facts/time and offers one scoped retry, clear filter and focus. |
| Monitor and commands | Pause display only, anchor inspected UTC record, announce new activity once, resume latest verified; static report shows newer only. Wallet filters preserve Live state/commitments/unresolved count/permitted action and original order. Navigation never sends/retargets/revives review; lost scope masks private evidence. Matching readback confirms effect; pause/stop ≠ closure. |
| Feedback | Retain wallet in Copy settings/assessment; comparison separate. Brief status Alert, details/actions outside announcement. Show conflicts/effective differences. Shared patterns need ordinary/adverse examples with same limits/recovery. |

### Account review

Show the selected wallet beside approval and recovery. After a missing approval reply, show unknown commitment, keep the same reference and block duplicate decisions through reload, fresh sign-in and return from another wallet. A missing row is inconclusive. Only a verified original order or durable refusal can resolve the gap.

Keep read access independent. Connect for Live uses a one-use request from Accounts and the verified launcher's protected input. Show wallet, signer, permission deadline and holds. Carry the trader and saved revision into Builder. Preview grants zero debit. Bind the exact leaders, weights, fixed or future outcome rules, allowed sales, fee and debit limits, count, expiry and worker before confirmation. Show remaining shares, missing exit capacity and the separate exit-only decision. Installation resume affects every eligible wallet and needs its own review. Retire a stale review on edit. Distinguish the confirmed mandate from each subsequent order decision. Show the controlled balance separately from unverified provider spendability.

Reject suspected credentials before forming a public search or retaining free text. Identify a verified duplicate connection by its existing record. Keep a fresh, independently verified cash reading when another fact times out. Show the missing fact, observation time and retry. Withhold spendable funds until proven. Recheck account identity on continuation expiry and mask records on access loss.

Keep the account, saved revisions, weights, rounded member budgets and residue visible together. Invalidate the result on edits and account changes. Expose host recovery details only with delegated control. Distinguish an unsent refusal, an uncertain send and a settled receipt. Preserve original intent and observed units on return.

### Shadow decision

Keep same-name/wallet strategies distinct by full draft reference, Item actions and revision. Reflow proposed/saved terms and exact figures. At 1280 × 720 retain draft, debit limit and Preview on edited timing; editing Shared proposal restores enabled review focus and keeps members/source.

Builder → linked Independent: distinguish saved revision, unfinished edit and frozen run; full run ID, simulated available USD and limiting rule at heading/period. Trace skip/reservation to event, clock, evidence and cash effect; stable selection; Back restores change/focus. Save inactive; create/find run does not monitor. Distinguish verified state from command attribution after interruption. Preserve evidence order and the selected run through reflow. Shared creation shows monitoring, both entry permissions and first observation. Partial execution leads with filled/requested quantities, canceled remainder, fees, cash effect and remaining exposure. Live review shows actual authority/account without affecting Shadow; changed/removed revision invalidates it.

### Account decision

Public watch ≠ access. Show mode, trading wallet, available pUSD, BUY cash, SELL units per asset and unresolved coverage together. Preserve verified positions and balances when history is missing. Mask private facts when access or identity fails. Give a precise next action for pending, paused, rejected or revoked access. Obligations survive revocation.

Keep the same record through reflow and interruption. In shared tables verify the exact held or committed asset ID and clock, colliding IDs, missing rows, larger pages, removal, keyboard return and doubled text.

### Reviewing a copy rule

Control shares [modeled pricing](../polysia/preview.py) with Shadow. Representative: 50% × 9 vs 11 leader shares, price 0.50 USD, minimum five shares, 5 USD cap. Targets 4.50/5.50; valid skip zero debit; qualifying debit 2.777500 simulated USD incl. 0.027500 fee. Hypothetical cost ≠ payment. Show gross, target, fee, partial/skip, all-in cap, reason and monitoring consequence; missing ≠ zero. Valid preview precedes save; activation retains original wallet/draft/revision/mode on new revision arrival. Installed test rejects a swap even if wording stays.

## Required check

Choose by what the user could see, misunderstand or do. Apply Q01/A10 to the affected scope. Reuse evidence only for matching inputs, behavior and conditions.

**Visual comparison.** Pair the [verified source](../DESIGN.md#verify-the-design-source) and the built product at the same viewport, zoom, device scale, browser, fonts, theme, density, time, motion and data. Compare the rendered contents, including controls, charts and rows. Save inputs, version, both captures and a zero-tolerance pixel diff. Check that a one-pixel mutation fails. Any missing pair, unstable capture or unequal pixel leaves that comparison open. No masking or automatic reference replacement. Distinguish missing data and production-only states from layout differences. Never erase real warnings or invent data. Verify signed-in, masked, expired and unresolved states separately.

**Isolated copy or spacing.** Verify the task, visible text, accessible name, fit and contrast in context. Add a constrained check if wrapping or fit can change. Use the full check if meaning, identity, amount, unit, risk, authority, behavior, shared components or accessibility could change. Otherwise this check is sufficient.

**Full check.** For shared, financial, uncertain or other substantive changes and for releases, inspect each affected decision at 1280 × 720 and at its meaningful constrained transition. Cross the transition in both directions where the layout actually changes, including after text resizing. Exercise the real task from its normal entry in Repository check. Include a valid and a deficient case, interruption, recovery and a second real consumer for shared changes. Verify visible and accessible labels, current location, meaningful content, requests, effects, refusals and integrity. Reject hidden labels, false success and heading-only content.

**First usable frame.** After the user's action and before test-driven scrolling or focus, verify identity, authority, amount, unit, reason, effect or uncertainty, continuing risk and safe next action together. For accounts include mode, wallet, available cash, warning, Pause and Revoke. Keep four ordinary orders visible at 1280 × 720 and the full `12,345,678,901,233.723456 pUSD` on one line at 1024 CSS pixels wide. Check normal and scrolled states for obstruction.

**Continuity.** An explicit view change may focus its target once. Passive updates, resizing and zoom preserve the selected record, reading position, focus, input, caret and selection. When navigation changes layout, preserve the focused destination or return to its trigger if unavailable. Leave unrelated focus in place. Opening search reveals the existing query. Only Clear or the established Escape action clears it. Compare continuous resizing with a stationary control. Preserve normal refresh and freshness without resize-triggered reads, writes, duplicated effects, unnecessary remounts or observer loops.

**Accessibility.** Meet WCAG 2.2 AA on critical flows. Measure each relevant density on actual controls against the product's ordinary target of at least 44 × 44 CSS pixels. Verify keyboard-only operation, pointer input, visible focus and return, contrast and forced colors. Check charts, focus and financial evidence in Light, Dark and system appearance, including changes while open. Exercise [reflow at 320 CSS pixels](https://www.w3.org/WAI/WCAG22/Understanding/reflow.html), [200% text resizing](https://www.w3.org/WAI/WCAG22/Understanding/resize-text.html) and real desktop browser zoom. Keep necessary two-dimensional scrolling local to the table and preserve exact values and actions. Record the actual browser and assistive technology used.

Bind [destinations](../frontend/src/app/destinations.ts) to populated installed tasks: empty/access cases, both shared modes, secondary decisions, returns/focus/open-view changes. Retire replaced component's exclusive handlers, styles, assets, dependencies, examples and consumers; before substitutions verify owner, valid recomposition, installed files and hashes from same clean build.

**Scoring.** For every required layout of each decision under the full check, assess both items in every pair independently. Award one point for each verified pass.

| Dimension | Pair |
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

Each layout requires at least **19/20** and every mandatory check must pass. Record results and reproducible deductions per layout. Never average scores or score an unseen state. A usability score, passing structural check or engineering review cannot satisfy visual comparison. [Q01/A10 evidence](acceptance.md#interface-qualification), independent review, newcomer understanding and owner visual approval remain separate. Local checks cannot close them.

## Identity, discovery and continuity

| ID | Required outcome and due interaction evidence |
| --- | --- |
| UX01 | Full verified address selectable/copyable; malformed identity, confirmation and copy-failure fallback. |
| UX02 | Official profile only for attributable verified identity; matching/unavailable destinations. |
| UX03 | Explorer only for verified chain/address; stale, unsupported and unrelated evidence. |
| UX04 | Private notes; keep typed/confirmed versions through conflict, durable readback and recovery; exclude from diagnostics/public export. |
| UX05 | Exact visible wallet/selection/scope for related actions; rapid retarget and narrow access without implicit writes. |
| UX06 | Supported names/handles/approved HTTPS profile URLs/addresses; distinct ambiguous matches, invalid input and fixed destinations. |
| UX07 | Recent history deferred; if selected, deliberate bounded recording, dedup and clear without affecting bookmarks. |
| UX08 | One deliberate bookmark per family/address; existing, hidden, restored, unsaved and same-name drafts without duplicate writes. |
| UX09 | Verify the private installation and owner before connecting an existing account. Confirm wallet, signer, scope, expiry and fresh private evidence. Keep public watching independent. Prove late-response isolation, replacement, pause, disconnect, removal and safe re-entry. External registration stays outside scope. |
| UX10 | Remove each provider filter independently with keyboard and pointer. Verify focus, effective scope and remaining filters. |
| UX11 | Reset supported family/category/sort defaults and saved period, retain compatible selections/durable records; explain incompatibility. |
| UX12 | No result, missing, stale and failed data distinct; retry retains input/scope/verified evidence without widening risk. |
| UX13 | Distinguish loaded distinct identities, provider total and browse limit; overlapping pages and unknown totals. |
| UX14 | Alternate/random discovery optional; test population, empty/single-item if selected. |
| UX15 | Return exact originating scope/page and useful focus; reordered and vanished origin. |
| UX16 | Column controls optional; hide/reset/reorder preserve rank, selection, units and accessibility. |
| UX17 | Research export optional; verify subset/scope/coverage/source/times, exclude private notes; preserve supported run/period exports. |

## Trader and market evidence

| ID | Required outcome and due interaction evidence |
| --- | --- |
| UX18 | Latest attributable observed event, source clock, age/type/coverage; tied, future, undated and cached evidence. |
| UX19 | Daily PnL optional; consecutive verified boundaries, timezone, coverage, realization/cash-flow basis; marked rank change ≠ cumulative realized PnL. |
| UX20 | Classify public open/increase/reduce/close only with starting inventory and attributable transitions; partial/unknown history if offered. |
| UX21 | Win rate only with qualified population/denominator/weighting; resolved/unresolved and small samples if offered. |
| UX22 | Match condition, outcome token and slug; verify return to original position. |
| UX23 | Complete resolution rules, observation time, scheduled end/reported closure; separate redeemability proof. |
| UX24 | Position age optional; opening/lot evidence and coverage, current snapshot carries own clock. |

## Strategy, simulation and operations

At decision show fixed allowance or variable cap; zero full allowances ≠ variable unaffordability. Actual shortage shows available and required simulated USD from same decision. Keep reason-only recorded observation. Interrupted read disclosed even if switch not paused. Dated comparison shows proposed UTC dates and clock source before request; retry same interval, retain valid daily facts across incomplete windows.

| ID | Required outcome and due interaction evidence |
| --- | --- |
| UX25 | Authoritative cash, reservations, admission limits and fixed-allowance assumptions; current/historical shortages. |
| UX26 | Server-owned shares, price, fee, minimum, depth, rounding; withhold unsupported conversion; stale, adverse and incomplete quotes. |
| UX27 | Potential payout ≠ fee-adjusted result; receivable ≠ spendable cash; unknown basis, unsettled/disputed outcomes withhold actionable payout. |
| UX28 | Leader/follower price matches outcome, times, depth and threshold; book spread ≠ adverse difference; one-sided evidence. |
| UX29 | Before/after budget, allowance, policy, exact draft/run revisions; conflict, dirty close, explicit discard, lost acknowledgment. Save inactive; explicit activation separate. |
| UX30 | Preserve observed value, clock and past decision threshold through newer observations and cache eviction. |
| UX31 | Exact run and UTC interval → skipped journal sequence/evidence; export integrity, retain last verified export through malformed results. |
| UX32 | Verify worker/running revision; idle, stopped, delayed and telemetry unavailable distinct; collection loss/restart. Status/navigation grant no supervision authority. |
| UX33 | Settings → Appearance offers Auto (default and reset), Standard and Compact table spacing. Explain how table width and field priorities affect spacing. Keep the saved choice revisioned and distinct from the spacing in use. Auto uses Standard with ample room and fits more rows when constrained. Verify isolation, legibility, keyboard and pointer operation, reset, interrupted readback and conflicts. Resizing preserves the preference without automatic writes, extra reads or strategy effects. |
| UX34 | Critical keyboard tasks, visible focus, reliable return, safe Escape and dirty-edit preservation. Custom shortcuts optional. |
| UX35 | Command palette optional for demonstrated task; canonical action identity, focus return, no implicit financial action. |

## Receipt and failure controls

[Wire and receipt owner](architecture.md#workspace-api-contracts) defines identities/version fences. Verify actual outcomes:

- Bounded cancellation and HTTP/shape rejection; retain last-valid attributable data; ignore late/out-of-scope responses. Read original mutation before retry.
- Research family/period/category/sort/cursor/address/receipt/clock scope; stable selections, matching comparison, exact distance/direction or missing reason. Requested budget/entry vs actual fit; no implicit save/trade/reserve.
- Save exact ID, next revision, full wallet/name/policy/budget/allowance/preview; superseding revision, unknown commit and duplicate activation; retain typed/confirmed values until explicit resolution.
- Wallet/position scope, cursor/page uniqueness/progress, more/next, observation and stale/unavailable. Reject different wallet. Bind run/account to exact mode/version/members/terms/limits; keep pending/pause/unsupervised/restore/dispute/slot constraints and server authority.
- Exact staged release, unknown/staged/done, interrupted readback; verify backup bytes/SHA-256/transfer limits before complete claim.
- Signed decimal strings/scales preserved, missing ≠ zero: `-0.00000001`, `0.00`, `null`, `90071992547409931234.0100`. Fractional UTC and requested IANA zone; synthetic `2026-12-10T20:00:00.001002+03:30` = `16:30:00.001002 UTC`; chart geometry may approximate, exact evidence available.

## Qualification

On returning to Accounts after removal, show unresolved order risk before inspection. Conceal amounts and identifiers until the owner opens details. Check absence, pending, unavailable, reload and a different selected account. A current grant, original mandate receipt, proposed replacement and order approval are distinct. Compare old and proposed rights, limit, fees, memberships and expiry. A manual-only review must work without creating a draft. Verify that a later draft edit cannot change a reviewed run, and that stopping an order after dispatch never promises cancellation.

Apply the [full check](#required-check) to real tasks in public discovery, saved research, inactive drafts, wallet evidence, Independent Shadow, Shared Forward, Replay and authorized operations. Require independent rendered financial review against Q01/A10. Record automated results, independent findings, actual human observations and owner approval separately before installation or propagation. Headless evidence may support only unchanged verified server guarantees.
