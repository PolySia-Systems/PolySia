# Acceptance and evidence

Use the [requirement criteria](../POLYSIA_MASTER_PLAN.md#11-acceptance-and-evidence-record), [current state and authority](project-state.md), and the affected [implementation owners](architecture.md). This index records applicable evidence, its scope and remaining gaps. It is not a running-installation report, an authorization or a substitute for the exact candidate's independent review and required CI. Historical observations apply only to their tested release/environment; never transfer an approval to changed behavior.

## Installed product qualification

**HOLD.** The accepted baseline is [bf3062a](https://github.com/PolySia-Systems/PolySia/commit/bf3062a76dd59bda606cd9f42029ef731cfdca36) with a successful [Repository check](https://github.com/PolySia-Systems/PolySia/actions/runs/52005591241). Retain the requirement map below. A baseline or isolated result cannot qualify a new installation.

| Gate | Status | Missing decision or evidence |
| --- | --- | --- |
| Gate R1 | Partial | Protected sign-in, wrong-target refusal and revocation exercised on separate installations. Require CI, exact installation identity and independent review for the release. |
| Gate R2 | Partial | Controlled later-page selection and exact transfer through a reopened draft. Newcomer assessment on current data remains open. |
| Gate R3 | Partial | One authorized installed account returned eleven successful reads on 0.2.7 including cash, inventory and four wallet pages. Local removal and owner revocation verified. A second device and human exercise remain open. |
| Gate R4 | Partial | Two distinct accounts read separately in private installations. Concurrent switching used synthetic accounts. Real coexistence and the full approved grant lifecycle remain open. |
| Gate R5 | Partial | Controlled page boundaries, correction history, scoped receipt matching and a subsequent complete installed wallet feed. The earlier failed request remains unexplained. Populated real orders, exact fees, spendable funds and mixed attribution remain unverified. |
| Gate R6 | Partial | Disconnected native manual and copied entries, attributed exits, account pause, scoped stop, readback and held recovery. No funded qualification. A lost pre-acknowledgement identity can require independent resolution. |
| Gate R7 | Blocked | Installation capability is separate from permission. No spending authorization or funded qualification. No financial effects on QA. |
| Gate R8 | Partial | A scheduled public check completed 12 cycles with 36 attempts. Controlled signals, quiet scans, brief interruption and expired coverage use synthetic feeds. Natural market continuity remains unverified. |
| Gate R9 | Blocked | Layout and replacement checks, owner approval, novice and assistive evidence. |
| Gate R10 | Partial | Compatible local mixed-image interruption and rollback, stopped provider archive and transfer. Require exact assets, authenticated supply, operations and recovery evidence. |

### Private operations and account evidence

[PR 82](https://github.com/PolySia-Systems/PolySia/pull/82) carries the final candidate identifiers, CI and review disposition. This record extends the gate map without granting release or trading authority. All ten outcomes remain **Partial** pending full journey evidence. Independent checkpoint A accepted the reviewed controls through `85c3721`. Its verdict does not extend to later work. The entries below are implementer observations unless noted. Reuse only the named behavior on matching sources.

| Outcome and journey | Environment, effect, refusal and recovery | Evidence and remaining boundary |
| --- | --- | --- |
| 05 · J1 | Private Helsinki installation, nondefault loopback, owner code, session revocation and separate launcher return. Refuse target mismatch. | `c1c624e` and `1020c10`, [operator tests](../tools/tests/test_operator_ownership.py). Need disposable host reboot and unaided return. |
| 02 · J1 | Compare installed app, worker and engine. Mixed versions block replacement completion. Return to held originals on interruption. | Helsinki `efdf2f3` → `c1c624e`, [recovery matrix](../tests/recovery_fixture.py). Require current paired images. |
| 01 · J1 | Operations separates address families and observation age from installation identity. Stale observations require another private connection. | Helsinki `1020c10`, [launcher](../tools/connect.ps1). Separate NAT and changed-route evidence outstanding. |
| 03 · J1 | Refuse missing recovery evidence before stopping. Controlled interruption between replacements rolled back. Held restore ran separately and could start independently. | Helsinki synthetic fixture and [isolated recovery CI](https://github.com/PolySia-Systems/PolySia/actions/runs/52300214239) on the `c1c624e` tree. Real independent custody and authenticated distribution untested. |
| 07 · J2, J5 | Two installed tabs lost a reply, retried and distinguished a competing save from their own. Layout and preference editors use one atomic checkpoint. | `85c3721`, local PostgreSQL revisions 1–8, [settings](../polysia/api/models.py). Separate restart, reversal and export on `e88bc38`. Installed damaged draft left Halt and Settings available. [Console recovery](recovery.md#recover-damaged-preferences-without-the-browser) refuses stale review, invalid prior values and a changed database in [PostgreSQL](../tests/test_owner_backup.py). Require current installed recovery. |
| 06 · J3, J4 | With tabs closed a paused worker triggered one incident at 61 s and resolution 63 s later at an isolated receiver. Restored worker and disabled alerts. | Helsinki `1020c10`, [delivery](../tools/alerts.py). No external recipient. Queue pressure and loss through update require separate proof. |
| 04 · J2, J3 | Final admission rejects changed permission after durable dispatch. Keep unknown sends held. Stop and maintenance also reject outstanding custody. | `85c3721`, [execution](../tests/test_execution.py) and [recovery](../tests/test_execution_recovery.py). On `6f7bc04` one browser confirmation, browser closure and separate synthetic offer led to one supervised POST. A missing valid offer disabled approval. Full two-wallet installed race and reconnect outstanding. |
| 08 · J6 | Disconnected native Copy recorded one attempt, 10 shares at 0.50 plus 0.025 fee. Distinguish callback timing from physical transport. Missing boundaries stay unknown. | `e88bc38`, `test_native_copy_timing_tracks_the_settled_receipt` and [arrival samples](../tests/test_strategy_policy.py). Discovery and Builder now scope the latest native timing to the selected leader. Local `6f7bc04` compared browser and journal on the same settled copy. Handoff to acceptance took 15,260 µs, one distinct fill arrived at 26,229 µs and the terminal callback at 26,455 µs. Do not sum these offsets. Broader comparison and interruption evidence remains due. |
| 09 · J2, J4, J7 | Installed shell with substituted wallet responses kept 5.050000 uncertain on the first wallet. Second wallet retained 24 cash on a rate-limited positions read. Revocation removed private values. | `e88bc38`, [overview](../frontend/src/workspace/overview.tsx) and [account cases](../frontend/tests/destinations.ts). Expired pending evidence stays unverified and detail targets the priority intent. Signed-in clients reject foreign database lifetimes. The signed-in overview test pairs a delayed read with a second wallet and a 429. Changing the grant removes the previous balances and timing together. Full layout and assistive evidence remains due. |
| 10 · J7, J8 | Browser fixture downloaded signed cash legs −1.51, −1.01 and +0.49, subtotal −2.03 including 0.03 fees. Interrupted traversal withheld the file. Separate PostgreSQL cases cover correction lineage and renewal. The bounded cash-only control gives 112 − 100 − 10 = 2 USDC. Missing opening evidence suppresses income. Late signer evidence affecting a closed lot invalidates both formats. Whole-wallet valuation is unverified. | `e88bc38`, [statement](../polysia/execution_statement.py) and [account reads](../tests/test_account_access.py). On local `6f7bc04`, a normal Builder confirmation, disconnected receiver, real database and browser downloads shared one decision. Journal and both period files agreed on −5.025 pUSD including the 0.025 fee. The provider was synthetic. The current page export and multi-page corrections require separate checks. |

Keep synthetic effects, real provider evidence and human acceptance separate. Before release the owner must authorize the target and nominate an independent operator for protected recovery and verified distribution. Record actual post-restore holds, installation and signed asset identities. The owner and human participants must exercise private access, concurrent accounts, the second device, delivery and resolution, and applicable assistive tasks. Group 12 retains final visual and human acceptance. Natural observation and any eventual funded qualification require separately authorized conditions, monitored limits and reconciliation to provider evidence. None is authorized here.

### Reproduce the controlled decisions

Start with the [isolated check procedure](../POLYSIA_EXECUTION_SETUP.md) and the pinned runtime. Preserve normal test selection for qualification. The following cases identify specific obligations in the integrated run.

- [Statement and decision recovery](../tests/test_account_access.py) covers unavailable valuation, loss of authority, different fees under the same offer, concurrent confirmation, closed grants and archive replay. Check one provision, zero unintended orders, the exact approved terms and separate current status. A conflicting or incomplete wallet snapshot must withhold controlled debit capacity. Confirm the [statement and retry focus](../frontend/tests/editing.spec.ts) in the browser.

- [Controlled successor](../tests/test_account_access.py) checks both unused and previously used permissions. Race withdrawal against a delayed confirmation. Require either its exact receipt or a permanent refusal for that request. A stop during concurrent confirmations must prevent both changes. After an automatic order, reject a successor until settlement, then require a fresh offer and a separate confirmation. Verify previous charges and both original decisions on stopped recovery. The [return check](../frontend/tests/editing.spec.ts) must warn before inspection, conceal private details, and clear after reconciliation.
- In the same installed exercise, opt into automatic copy and group three leaders into two strategies. Close the browser before publishing a new occurrence. Check the [monitor](../polysia/execution_worker.py), dispatch journal, receiver and private statement separately. Require one decision for a qualifying action and no new sends for historical, duplicate, held or expired events. Compare the signed quote debit for each buy with the signed shares for an authorized sale. Verify the opening, other strategy inventory, fees, gross purchases, sale quantity and remaining shares in Accounts and the downloaded page. Partial coverage must leave attribution unresolved. A slow physical submission must allow further observations without a second sender.
- [Account entry pause](../tests/test_account_access.py) must allow a queued protective sale and a later qualifying reduction while blocking new buys. Change the writer before dispatch and require no send. Restore both histories and refuse a control record that misstates which orders it withdrew.
- Use the ordinary installed owner entry, a private database, two synthetic signers and a disconnected worker. Substitute only external SDK responses and the independent venue at their transport boundaries. Never inject a mandate, reservation, receipt or wallet result through a product override. Share the order socket directory read-only with the app and writable only by the worker. Check default refusal. From a private worker terminal use [prepare](../polysia/execution_operator.py) with the selected wallet, market slug, outcome index, asset, lifetime, actions, maximum debit, fee allowance and entry limits. Approve the matching plan in Builder. Compare the signed request, [dispatch](../polysia/execution_evidence.py), native events, independent order and trade reads, transaction, position, cash, fee and downloaded statement. Cut a reply after acceptance, restart and verify the original decision. Count physical requests and prevent any resend. Verify both processes have no external route during the synthetic exercise.

- [Account checks](../tests/test_account_access.py) exercise the installed HTTP boundary. Retain all 799, 800 and 801 original records across refresh. Add a new event while revising 32, 33 and 115 prior rows. Follow the wallet checkpoint, signer continuation and separate position cursors. Reject another account or a removed grant. The 101st position and 513th signer leg must each appear once.
- Compare 64 and 65 missing local confirmations, 512 and 513 historical signer rows, and 800 and 801 positions independently of display pagination. Require the exact final asset, bounded repeated work and refusal on incomplete or conflicting data. Check the [rendered statement](../frontend/tests/editing.spec.ts) before and after attribution changes. Inspect the matching download.
- Exercise the same package with outbound transport physically blocked. Check the default profile, installation binding, prepared scope and separate owner confirmation. Interrupt between durable venue acknowledgement and final callback. Deliver independent full, partial and unfilled evidence twice. Require one physical request and exactly the supported posting. Contrast a missing ID, a changed grant and an unresolved mismatch. Compare empty all-leader coverage, interruption, recovery and gap status on return.
- Interrupt the worker after acknowledgement while a protected GET is in flight. Inspect the held reservation and the interrupted read separately. Require all readers to have stopped against the original volume and complete expired set before further admission. Verify one submission, no inferred HTTP outcome, no early release, and exactly one posting after independent terminal evidence. A live reader, mixed leases, altered record or different mount must retain the hold.
- [Order controls](../tests/test_execution.py) reserve two instructions before stopping the first member. The remaining member and manual variants must each pass one final admission when available cash rises. A decrease below the requirement must refuse. [Native receiver](../tests/native_receiver.py) runs on loopback with the external network disabled. Each of 425, 429, server error and reply loss must produce one physical order attempt with a previously committed reserve. The independent database read must retain uncertainty.
- [Test-only fixtures](../tests/installed_orders.py) cover process races and delayed responses separately from installed native qualification. The [browser checks](../frontend/tests/editing.spec.ts) change the cap on both sides of a delayed response and inspect unknown exposure and the downloaded amount, fee and shares. [Installed HTTP](../tests/installed_shadow.py) retains a verified replay as research evidence, exercises one lost approval reply and confirms the partial settlement in the database. Its synthetic receipt cannot qualify native transport.
- [Recovery](recovery.md) requires protected operator capacity and matching archive identity. A PostgreSQL 19 transfer with three stopped mandates preserved four intents and 18 events. One copied order was closed, three instructions were withheld. The independent target retained zero reserve, zero pending sends and revoked private access. The [negative cases](../tests/test_owner_backup.py) preserve the exact byte limits and reject invalid journals before dumping.

These are controlled engineering observations. Record exact candidate, inputs, integration checks, independent verdict and any remaining scope in the PR and protected release receipt. Human use, live permission, signal-bearing observation and public artifact verification need separate evidence.

### Account, worker and recovery boundaries

- [Browser](../frontend/tests/discovery.spec.ts) and [API](../tests/test_api.py) reject key-shaped public searches before URL construction or lookup. Verify ordinary names and typed transaction IDs. [Installed reads](../tests/test_account_access.py) retain fresh cash through missing orders or restrictions only with renewed scope checks. Check duplicate connection, changed owner and unavailable spendable funds.
- Compare 450 initial transactions followed by 100, 101 or three bursts of 101. The same [checkpoint test](../tests/test_account_access.py) verifies two archive identity passes, at most four requests per refresh, all records once, correction history and withdrawal of a recent event.
- [Writer and host](../tests/test_execution.py) kill a newly ready idle worker, reject both old and new reviews while absent, then require exactly one healthy receipt. Retain prior-writer reservations and uncertain sends. Race terminal expiry with dispatch. A delegated host pause must release only proven unsent work on its target, return the original receipt and leave another wallet usable.
- [Recovery fixture](../tests/recovery_fixture.py) checks the same-entry revocation and archives predating account addition, replacement or removal. Require the [documented holds](recovery.md#when-account-history-differs), including after replay.

### Late evidence and recovery

- Deliver a delayed approval after an empty lookup, reload and account switch. Block a second decision on the affected account until the original appears or the owner fences it under lock. A lost refusal receipt must replay safely. Confirm the peer account is usable. Charge each SDK attempt for 429 on orders, restrictions or both. Preserve cash only after a fresh permission check and verify normal recovery.
- Settle a partial fill after a local account rename. Replay worker and operator readback. Require one posting per fill under the original approval and reject a replacement grant even for the same signer.
- Recheck a closed IOC with a changed receipt and matching changed report. Keep both versions, hold further increases and reject the recovery seal. A foreign report cannot attach to the intent. Only a scoped resolution can admit a correction. Compare ledger replay with immediate, delayed, partial and voided settlement. A settled 2.01 pUSD and a pending 2.02 pUSD must exceed a diagnostic ceiling of 3.00 pUSD in either settlement order.
- Inject a report failure after approval. Reopen the intent and observe one reservation. A confirmed refusal permits another review. An unknown outcome requires readback. Queue each pair of manual and copied claims in arrival order. A stale unsent claim releases only its own reserve and an uncertain dispatch keeps its hold.
- During wallet backfill, withdraw a recent row and shift a historical page. Retain the evidence and withhold complete coverage until identities agree. Reject maker and out-of-window attribution to an immediate taker buy. After page expiry verify the directory and first page for the same account again. Access loss and a delayed response for a previous account must never expose its rows.

## Requirement map

| ID | Due scope | Status | Demonstrated scope / remaining boundary |
| --- | --- | --- | --- |
| G00 | M0 | verified | Scoped [foundation](#integrated-foundation-checkpoint), fresh reviewer, workflow and diagnostic correlation; changed harness requires fresh proof. |
| Q01 | M1 onward / [affected UI](product-interaction-requirements.md#required-check) | pending | [Discovery direction](#interface-qualification) has limited approval. Current rendered scores, independent and human review, owner visual approval and release decision remain open. |
| Q02 | Operator commands / M5 | partial | [Operator](#simulation-and-operator-journeys) installed command, noninteractive and recovery fixtures; full maintenance due. |
| A01 | M1 / M5 coverage | partial | [Discovery](#evidence-by-decision) public ranked/unranked, 3-family standing, Predictions assessment and draft; sample-limited, beginner/human breadth due. |
| A02 | M1â€“M3 | partial | [Draft / run](#strategy-and-execution) saved revision, preview, supported independent/shared Shadow, isolated Live-review lifecycle; intended account/actual funded cycle open. |
| A03 | M2 / M4 | partial | Controlled timing/price, partial/no-fill, later sale, pause, ambiguity, costs/settlement; funded due. |
| A04 | M2 / M4 | partial | Four installed Replay sizes, attributable action, repeats and cumulative proportional exits on verified lots; public completeness/live due. |
| A05 | When offered / M5 | partial | Independent and two-member pooled Shadow/replay, weighted and isolated competition; external concurrency unverified. |
| A06 | M1 / M5 extent | partial | Earlier Helsinki weekly rows + continuation on each family and scoped filters; Perps closed-lot/authenticated equity history unproved. |
| A07 | M1/M2/M4 | partial | Retained choice/terms/reason; supported settled simulated result; historical follower fills and natural eligible entry/exit open. |
| A08 | Optional provider only | unverified | Conditional; none offered. |
| A09 | M1/M3/M5 | partial | First/latest budget evidence and linked original draft+UTC ledger; synthetic expiry/revocation/collision. Actual permission and human return to the same account, settings and selection in another authorized desktop browser or host remain unverified. |
| A10 | M1 / [affected UI](product-interaction-requirements.md#required-check) | partial | Populated routes, interruption and scoped recovery in fixtures. [Desktop transitions, accessibility and newcomer comprehension](#interface-qualification) require separate evidence on the candidate. |
| A11 | Everyday / M2/M4 | partial | Revisioned period/settings, authority/read ceilings, tab overrides and exact financial terms in isolation; funded due. |
| A12 | M0/M1/M5 | partial | Prior tested owner access, startup, fixture backup/independent recovery, inspection/pause; full owner maintenance/custody open. |
| A13 | M2/M4 | partial | Removal, restart, durable recovery, stale executor rejection and independent progress; funded handover due. |
| A14 | M2/M4 | partial | Two controlled public streams, metered waits, protected progress, pauses/worker-loss recovery; sustained natural/funded load unverified. |
| A15 | Persistent observation / comparisons | partial | UTC boundaries, immutable postings, causal gaps, corrections/identity fixtures; attributable natural correction/longer observation due. |
| A16 | M2/M4/M5 | partial | Exact balances, disputed settlement, return capital, independent/shared UTC reports and isolated financial effects; natural/funded lifecycle open. |
| A17 | Deploy/update/recover / M5 | partial | Earlier matching stores restored selections and held run; [current line](#database-qualification) tested fresh and same-major updates, preserved restrictions after snapshot; target-specific recheck. |
| A18 | M0 / handoff | partial | Fresh continuation/recovery scoped to reviewed revision; repeat after changed guidance. |
| A19 | M0 / before financial effect | partial | Controlled provider input cannot grant authority; protected check and owner scope. Actual consent/funded action separate. |

## Evidence

- Match the [Repository check](https://github.com/PolySia-Systems/PolySia/actions) to the exact candidate. Keep the release and recovery receipts with the review evidence. Verify source, images, locks, contracts, assets, independent and chained restore, restriction retention and incompatible input rejection. Owner installation needs separate evidence.
- Independent execution qualification remains open for the current candidate. Verify synthetic peers, transaction interruptions, installed browser behavior and the resulting journal together.
- Use [exact candidate qualification](../POLYSIA_EXECUTION_SETUP.md#full-repository-check), actual entry and affected failure/effects/recovery. [Open gates](project-state.md#open-gates) remain separate.

### Change boundaries

Follow the [rule and writer map](architecture.md#ownership-and-change-checks) and [update boundary](architecture.md#application-update-boundary). For a candidate, link the integrated revision, runtime images, lock digests, test inventory and independent review. Keep local observations separate from release qualification.

- Compare reviewed terms, save identities, sampling and generated input limits. [Admission](../tests/test_api.py) rejects malformed local scope before lookup. [Persisted history](../tests/test_discovery_history.py) and [recovery](../tools/tests/recovery.py) verify their own inputs.
- Validate a complete observation batch before writing. Exercise malformed tails, nested mutation, locked policy changes, committed pending work and competing recovery in [Independent](../tests/test_shadow_cycle.py) and verify [Shared](../tests/test_joint_shadow.py) schedule and receipt identity separately. Repeat [reader replacement](../tests/test_joint_forward.py) and saturation when cadence or claims change.
- Check scoped receipt and cache identity in [browser contracts](../frontend/tests/contracts.mjs), then exercise actual interrupted edits, reflow, report return and control readback in [browser journeys](../frontend/tests). Match the [rendered requirements](product-interaction-requirements.md#required-check).
- Check [installed ownership](../tools/tests/test_operator_ownership.py), then qualify the actual installed agent on empty synthetic projects. Include repeated setup, missing and conflicting offers, failed and interrupted replacements, rollback, maintenance hold, retained identities and restoration. Archive completeness and header integrity require separate checks.

## Research and discovery

### Buyer evidence and decisions

[Review](../tests/test_discovery_review.py), [history](../tests/test_discovery_history.py), [installed return](../frontend/tests/installed.spec.ts): first purchases, six three-place methods, matched event overlap/concentration, fixed selection/cash, source reconciliation, interrupted/changed wallet refusal and retry original review without save. Independent comparisons exclude linked purchases, preserve cash effects; affected contradictions withheld. Recheck current entry price/terms. No synthetic method superiority.

### Scheduled Predictions evidence

[Search/history](../tests/test_discovery_history.py), [limits](../tests/test_read_limits.py), [contracts](../frontend/tests/contracts.mjs), [Discovery](../frontend/tests/discovery.spec.ts): bounded schedule/expiry/retention, spare attempts, mutable-control vs immutable effect, interruption and same-grant recovery. Contradictory settled control rejected; invalid member/event withholds only dependent panel; tie/unranked/own replay valid. [Current operating parameters and owners](architecture.md#discovery-delivery).

### Automatic copy checks

Authorized nontrading workspace, opt in through [Buyer research](../README.md#find-and-revisit-a-trader). Dedicated existing directory outside checkout in `POLYSIA_RECORDING_DIR`, [read-only override](../deploy/discovery.compose.yaml) for app+worker: `docker compose -f compose.yaml -f deploy/discovery.compose.yaml`. Outside Compose set absolute `POLYSIA_DISCOVERY_RECORDING`. Authorized supplier atomically replaces `current.json`; mount grants no read permission.

UTF-8 `predictions-recording.v1` â‰¤1 MiB, â‰¤24 wallets, [input contract](../polysia/discovery_recording.py); monetary/quantity millionths, Unix ms; attributable SDK activity, source/event terms, order/transaction receipts, transfers/fees/rebates, inventory boundaries, pre/entry/delayed books and uncontested settlement. Completeness supplied, not leaderboard proof. [Trials](../tests/test_discovery_trials.py) cover 17 fields, fixed/share-for-share/one-second-delay runs, duplicate/reversed requests, linked/altered/incomplete/late/over-capacity evidence/expiry/recovery. 24 runs per grant incl. partial; identical retry reuses slots; one transaction log/fill across wallets, distinct logs may share order. Pass requires reconciled trader profit without rebates, independent matched events, best-event control and separate later comparable period; copy & delayed result net/downside/participation/best-event checks; correction invalidates affected prospective selection, evidence expires 21 days after window. Dispute blocks affected replay only. No predictive/financial permission.

[Cost](../polysia/discovery_cost.py): fixed deadlines (45 s missing-check allowance; first preparation), startup attempts/distinct first passes, upkeep/passing wallet observations; zero denominator unavailable; late outcomes don't change past counts; separate time/bytes/runs. Independent cold method needs cycle-relative `timing`, `available_ms` and per-method `requested_ms` for all/week/sample/settle/applicable wallet reads; missing clock or cache makes estimate unknown. [Browser](../frontend/tests/discovery.spec.ts) and [installed return](../frontend/tests/installed.spec.ts) validate same wallet/values, partial vs recorded, focus & original receipt recovery with no new search; natural advantage, human usability, assistive technology and funded use remain unverified.

### Using existing journals

[History](../tests/test_discovery_history.py): authorized nontrading QA `python -m polysia.shadow start-replay --leader ADDRESS --budget 100 --entry 4.04 --policy hold_to_resolution --start-ms START --mirror` for reference; replace `--mirror` with `--reference-run UUID` for follower. Send [recorded array](../polysia/shadow_evidence.py) stdin to `python -m polysia.shadow replay UUID`. Gap needs matched opportunities/terms/size; daily delta needs covered UTC interval and both balances; `covered_from_ms` to exclusive `source_ms`. Inventory-only [FillBatch](../polysia/discovery_measures.py) `predictions-fills.v1` below study limit on both capture processes. Preserve original check, focus and attributed result on retry without new search; withhold dependent contradiction only.

### Supplied Predictions study

Local nontrading only: `POLYSIA_DISCOVERY_STUDY` absolute path to one UTF-8 JSON object â‰¤512 KiB on participant capture; unset in normal use. [Study model](../polysia/discovery_measures.py), [producer fixtures](../tests/test_discovery_measures.py), [sample](../tests/test_explore.py), [browser input](../tests/study.json), [wire](../frontend/tests/contracts.mjs). Bound context/method/cost/terms/capital/half-open UTC window; issuer attests peer/event independence, uncertainty, complete opportunity manifest, attributed post-cost contributions/terminal marks, matched costs/missed quantities and opening proofs. Millionths, Unix ms. File stays local; scope/digest captured, missing/invalid/oversize/stale/future adds no value; no replay/admission or implicit provider read.

Check peer residual after removing strongest event/lower bound/count, midrank before tie-break, singleton unavailable. Matched distinct accounts require same decision/condition/basis and positive reference above quantum/error; latest 20 conditions based on first buys incl. misses, not late rebuy. Reconcile signed transfers/principal/fee/rebate once; net return needs flat boundaries, overlap distinct complementary outcomes/known inventory/positive simultaneous time, no intent inference. Invalid identifiable payload keeps manifest slot for duplicates; exact operands before display/sort. Unknown suppresses dependent measure only.

`python -m unittest tests.test_discovery_measures tests.test_explore`; [Discovery](../frontend/tests/discovery.spec.ts) Standard/Advanced same wallets/picks/sort/no search; leaderboard Differences independent; verify filter removal, inspection and exact signed and rounded values through reflow. **Test simulation** supplied evidence, **My copy** Shadow; no borrowing cohort/run/measure or view-triggered read. Separate from real performance.

### Evidence by decision

| Scope | Remaining boundary |
| --- | --- |
| A01, A06â€“07, A14â€“15 | [Public samples](api/selection-review.md) from bounded 21 Dec 2026 exercise: initial all/week boards, both-role trade page, selected standings/user pages, one increment with no event-time overlap. Sampled identity/subtotal only; no population, coverage, income, cadence, routine deep research or natural entry/exit claim. Consumed scope; no repetition. |
| A05, A07, A16 | Partial observed activity page, source order identity, cumulative series, terminal inventory and whole-period coverage need independent evidence. Attributable dispatch, compatible costs and prospective period needed for copy comparison. |
| E5 | Automatic/supplied controls distinct. Real positives for peer robustness, matched-cost/recent-condition gaps, net cash return and overlap, full histories/controls and unseen period remain open; no method advantage/calibration, E5 inactive. |
| A02–04, A09 | Dated choices and assessment through Builder. Human return under A09 and the matched individual and joint natural lifecycle remain open. |
| G00, Q01–02, A12–19 | Controlled schema 14 grant, history, admission and recovery fixtures and [exact CI](#evidence). Current owner or Helsinki installation, human usability, accessibility, owner visual approval and funded use remain unverified. |

Sample = overall Predictions, not topical/multiple families. [Source coverage](architecture.md#discovery-delivery); only supported Predictions terms copy. Real continuation and human verification in each family remain open.

## Interface qualification

### Discovery rankings and comparisons

Apply the [required check](product-interaction-requirements.md#required-check) to the exact candidate. Keep the following evidence with the decision it tests.

- [Discovery](../frontend/tests/discovery.spec.ts) and [editing](../frontend/tests/editing.spec.ts) cover same-wallet Standard and Advanced views, stable attribution, sort and picks, exact signed units and volume shares, hidden-sort cue, long source labels, comparison, original clocks and valid days. Verify sticky controls keep covered figures hidden and the Sheet is opaque, stationary and attributed at first focus. Check search retention, interrupted refresh, filter removal, dirty discard and focus recovery.
- [Destinations](../frontend/tests/destinations.ts), [operations](../frontend/tests/operations.spec.ts), [components](../frontend/tests/components.spec.ts), [substitution](../frontend/tests/substitution.ts) and [architecture](../frontend/tests/architecture.mjs) cover task effects, navigation focus and reflow. Pair rejection of aliased or raw controls, wrong units, hidden recovery and missing destinations with valid cases.
- [Installed Research](../frontend/tests/installed.spec.ts) checks rejection of reversed buyer evidence and retry in original order, scoped account reads, masking, access controls, return and recovery. [Shadow](../frontend/tests/shadow.installed.spec.ts) and [Execution](../frontend/tests/execution.installed.spec.ts) check frozen terms, original order identity, continuing risk while the display is paused and recovery after deficient comparisons without extra commands.

Owner approval of Discovery direction is limited to Light and Dark at 1920 × 1080, 90% browser zoom and 125% scaling. Installed QA, persisted return and the [open gates](project-state.md#open-gates) need their own evidence. Follow [brand ownership](../brand/README.md) and the [clean source rule](../AGENTS.md) for new design.

### Qualified design inputs

Follow [trust and reuse](capabilities.md#trust-and-reuse) before use. Inputs checked in Windows on 20 December 2026; bundle digest uses sorted relative UTF-8 paths, NUL and binary SHA-256. Publisher blobs verified in disposable storage. This record covers only the exact inputs and scope below.

| Source | Revision | Bundle SHA-256 | Executable / scope |
| --- | --- | --- | --- |
| Anthropic frontend-design | `c82f95bc9d46711013adb11f692bcd915f559ce0` | `d43ace63d22e3502ab5c53b63138dafd0431ed5fd2fa63320285c8167ab27de6` | Matched comparison arrangement. |
| Impeccable 4.13.16 | `ba1ff6f68a9f5ac8b0ef3275214765a0ec41a83f` | `3c5ee63d861040dddda3854d9690db483e77373fa146bc0a9d621faa8f9e8e73` | Windows launcher 0.1.51: `3a1faf4a05ad96092cc7cbe3c3799cf044802f0d2fd743fc2de14f85c8fe6b1a`. Root/target context, both themes, populated/degraded views; incomplete context rejected. |
| shadcn-ui/ui | `b37b8de86abf8da35698ac8a0249118959330ed6` | `3eb454d58a381f67e11901ad2aa73b73db74bf7ba7e8f4e8f5af7183202a5ddd` | CLI 4.24.1 entry: `f477679126fcb63661adfc55df6276b04a77ebe151b55a53057d6a18a9f59d4b`. Registry preview and existing composition; no wholesale replacement. |
| Leonxlnx/taste-skill 2.6 | `bada7b70eb0c0f0d59ebfeac5c3022d54646b0eb` | `0f23792f681886940986ccefa74195bc87ccbfa6cb471c0f7c66d79be5851f9b` | Density, exact figures and 44 px actions. |
| Vercel web-design-guidelines 1.1.0 | `18e8440f8e9eebe072fe1617bf19af957e942a97` | `31367f892daf8ff0601d34f5aa31c01b01a16a364591775e33d4c3342d30b999` | Offline command: `d246b026f4f29b5823a9cc857f9edf3d2507002e055e32040cadeaf3b38e0234`. Modified copy rejected; labels, scope, focused disclosure, retries. |

Later staged Impeccable 4.13.16 publisher target directory digest recorded 21 December: `4d33de56c7b9004fc5c3d9f15172099826c547a99984e7afda9f48cfcf6f224e` with same launcher digest. This is the staged target digest, not a substitute for verified full bundle identity; compare resolved scope before reuse. No fresh qualification claimed for this edit. For tool-assisted work retain the source, duty, observed effect and [applicable checks](product-interaction-requirements.md#required-check). Shared changes require a valid neighbor, rejecting case and second consumer. Fresh review starts at AGENTS, exercises nested UI, scoped read-only/copy and backend-only route as applicable.

## Strategy and execution

A02â€“05, A10â€“16. [Properties](../tests/test_shadow_properties.py), [cycle](../tests/test_shadow_cycle.py), [sales](../tests/test_shadow_sale.py), [joint decisions](../tests/test_joint_shadow.py), [Forward](../tests/test_joint_forward.py), [UTC ledger](../tests/test_joint_period.py), [execution](../tests/test_execution.py), [installed Shadow](../frontend/tests/shadow.installed.spec.ts), [installed execution](../frontend/tests/execution.installed.spec.ts) and [contracts](../frontend/tests/contracts.mjs): four worked sizes, boundary/fees/missing/adverse terms, cumulative allocations, partial/late/zero fill, shared funds/depth, aggregate over-approval; exact archived original trigger, terms, run/member and posting. Refusal and stale authority fence unsent work; lost reply original effect, not current state. Reopening/restart/pause/disputed settlement/correction, opening and closing checked independently, exact reports and retained evidence. [PostgreSQL](../tests/test_read_limits.py) and [cadence](../tests/test_worker_cadence.py) cover abandoned and committed admission, lost acknowledgement, cancellation, protected capacity, distinct refusal, unresolved lease/recovery, one charge/effect/no extra sends and healthy sibling. Actual permission, funded lifecycle, human and owner verdict separate.

## Account reads

[Provider contract](../tests/test_provider_contract.py), [watch/readback](../tests/test_watch_overview.py), [execution](../tests/test_execution.py), [installed](../frontend/tests/execution.installed.spec.ts), [operator](../tools/tests/test_operator_output.py), [restore](../tests/recovery_fixture.py): synthetic complete wallet-wide pagination incl. empty page, attributed BUY/SELL obligations, missing/partial history, identity conflicts, scope loss, expiry/revocation, denied/interrupted control, native partial and restart. Signer-filtered empty cannot release funds; no read-only trading key. Server authority; actual intended grant/private/funded and human/monitoring evidence remain unverified. [Account owner](architecture.md#public-wallets-and-account-authority).

## Research to draft

[Research decisions](../tests/test_research_decisions.py), [boundary](../frontend/tests/boundary.spec.ts), [Discovery](../frontend/tests/discovery.spec.ts), [editing](../frontend/tests/editing.spec.ts), [installed](../frontend/tests/installed.spec.ts): search/return/identity, comparable scope/clocks, original standing and budget evidence across eviction, private notes/conflict, exact fit/refusal/unknown quote, durable inactive edit and separate activation with lost receipt. Earlier installed public weekly rows matched observed source, not source total/clock. Human/assistive/provider breadth unresolved.

## Simulation and operator journeys

[Operator](../tools/tests/test_operator_output.py), [socket](../tests/test_socket.py), [installed Shadow](../frontend/tests/shadow.installed.spec.ts), [operations](../frontend/tests/operations.spec.ts), [backup](../tests/test_owner_backup.py), [restore](../tools/tests/recovery.py): actual effect/refusal, scoped revisions and holds, readiness vs collection, diagnostic correlation, retry/partial results, exact focus/recovery. Ordinary installed operator and human/current monitoring verdicts open.

## Backend and API

| Boundary | Reproducible checks |
| --- | --- |
| Published operation/diagnostics and failure | [API](../tests/test_api.py), [socket](../tests/test_socket.py), [client guards](../frontend/tests/contracts.mjs), [installed Fetch/lost reply](../frontend/tests/installed.spec.ts) |
| Provenance, precision, retention and sharing | [provider](../tests/test_provider_contract.py), [sharing](../tests/test_public_read_sharing.py), [decisions](../tests/test_research_decisions.py), [boundary](../frontend/tests/boundary.spec.ts), [editing](../frontend/tests/editing.spec.ts) |
| Financial representations | [actual PostgreSQL/engine fixtures through FastAPI](../tests/api_samples.py), [installed Ajv schemas](../frontend/tests/installed-contracts.mjs), [journal control](../tests/test_shadow_cycle.py), [shared steps](../tests/test_joint_shadow.py) |
| Trusted integration | [Python graph](../tests/test_architecture.py), [UI architecture](../frontend/tests/architecture.mjs), [contract consumers](../frontend/tests/contract-consumer.tsx), [operator ownership](../tools/tests/test_operator_ownership.py), [target guard](../tests/host/verify-target.test.js) |

## Discovery foundation

For a component update, verify the upstream base and candidate against their reviewed source and digest. Run `git merge-file -p local base candidate` on temporary copies. Stop on a missing base, mismatched digest or conflict. Review the diff against both inputs, retain local behavior and run the component keyboard checks including Close and Escape. If only a comparison source exists, review the upstream change manually.

[Registry](../frontend/components.json), [theme](../frontend/src/components/theme.css), [lock](../frontend/package-lock.json), [brand](../brand/README.md), [license](../frontend/LICENSE.shadcn.md) own current composition and notices; builds don't require shadcn CLI. Official [Base Nova dashboard composition](https://ui.shadcn.com/r/styles/base-nova/dashboard-01.json). Check Sheet composition and applicable provenance against the current source. [Graph](../frontend/tests/architecture.mjs)/[substitution](../frontend/tests/substitution.ts) shared ownership/positive-negative consumers; CI detached core absent assets and exact installed assets; no visual acceptance from automation. [Clean-tree rule](../AGENTS.md).

## Integrated Foundation checkpoint

Verify the controlled workload across restart with two subscriptions, a primary fill and no retroactive secondary fill. Check held restore of financial history, selections, settings and pending IDs. Reject truncated, wrong-digest and incompatible inputs. Controlled results leave natural activity, capacity and owner operations open. Follow [recovery](recovery.md).

### Core decisions and operating limits

[Architecture](architecture.md) owns current guarantees. Requalify affected boundary: scoped shared reads/identity/cursor, independent sibling and stale fallback; original preview/receipt and covering read, not mutable state inference. Retain compatible documented routes until actual deprecation/consumer proof. Narrow directory, indexed run identity, compact replay/immutable tape, durable capture 512-row bound, validated shared/independent reports and exact UTC boundaries; no speculative indexing/pooling without actual demand, loop ownership and maintenance fence. Keep transactional updates, fee/depth consumption, attribution, pending fence/recovery, readiness/diagnostics and independent held restore, both HTTP trust checks and guarded owner-volume repair. Actual disk reclamation and owner workload not measured. Keep stopped mutable-grant/client-authority/two-snapshot inference approaches retired; original receipts and identity determine effect. Historical task allowances and schema/public authorizations confer no new authority.

## Database qualification

A12â€“13, A17. Candidate qualification remains open until the exact release demonstrates rejection of incompatible server versions and archive headers, a verified same-major update, interrupted replacement with the hold intact, rollback and independent recovery of the original data. Match image identities, table fingerprints and access restrictions. Record evidence with the candidate. Follow the [runtime pins](technical-baseline.md) and [storage compatibility rule](recovery.md#match-the-release-before-recovery).

## Upgrade and qualification

[Runtime](technical-baseline.md), [recovery](recovery.md) and [qualification](../POLYSIA_EXECUTION_SETUP.md#full-repository-check): recheck exact wheels/image/lock/protocol/public scope and native calculation, compatible schema and independent held restore. Preserve original choices/revisions/funds/obligations and restrictions through interrupted update. Separate installed, independent, owner and required check. No new migration, private/public campaign or funded grant.

## CI qualification

The [workflow](../.github/workflows/ci.yml) must finish every scheduled job and cleanup. The browser job checks installed assets, controlled samples, Research and persisted appearance. Verify the [approved Discovery manifest](../tests/ci/evidence.py) and its recorded digest after transfer. Publish only the release and recovery receipts, masked `account-1440.png` and `discovery.txt` in the release receipt artifact. Keep raw Discovery images private to the runner. Backend owns the headless image, all Python tests and installed API samples. Decisions keeps Replay and Execution in order on one database. Recovery uses fresh storage. No job authorizes Live. The receipt binds the run, attempt, revision, application and test images, inputs, installed files and native results. Missing, stale, duplicated or incomplete evidence blocks Repository check.

If isolation or evidence fails, stop qualification. Revert the affected workflow and scripts together, then rerun the complete workflow. Compare elapsed time including queues, p90, runner minutes, transfer volume, case identities and first-attempt failures when changing the schedule.

[Integration evidence](../POLYSIA_EXECUTION_SETUP.md#after-a-merge) must refer to the unchanged archive and image from a successful full PR check. The original build retains its revision. Repository check rejects incomplete work and cannot qualify a new build from integration or documentation evidence.
