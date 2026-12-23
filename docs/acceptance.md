# Acceptance and evidence

Use the [requirement criteria](../POLYSIA_MASTER_PLAN.md#11-acceptance-and-evidence-record), [current state and authority](project-state.md), and the affected [implementation owners](architecture.md). This index records applicable evidence, its scope and remaining gaps. It is not a running-installation report, an authorization or a substitute for the exact candidate's independent review and required CI. Historical observations apply only to their tested release/environment; never transfer an approval to changed behavior.

## Requirement map

| ID | Due scope | Status | Demonstrated scope / remaining boundary |
| --- | --- | --- | --- |
| G00 | M0 | verified | Scoped [foundation](#integrated-foundation-checkpoint), fresh reviewer, workflow and diagnostic correlation; changed harness requires fresh proof. |
| Q01 | M1 onward / [affected UI](product-interaction-requirements.md#required-check) | pending | [Discovery direction](#interface-qualification) approved on bounded scope, current independent/physical/human/owner verdicts separate. |
| Q02 | Operator commands / M5 | partial | [Operator](#simulation-and-operator-journeys) installed command, noninteractive and recovery fixtures; full maintenance due. |
| A01 | M1 / M5 coverage | partial | [Discovery](#evidence-by-decision) public ranked/unranked, 3-family standing, Predictions assessment and draft; sample-limited, beginner/human breadth due. |
| A02 | M1–M3 | partial | [Draft / run](#strategy-and-execution) saved revision, preview, supported independent/shared Shadow, isolated Live-review lifecycle; intended account/actual funded cycle open. |
| A03 | M2 / M4 | partial | Controlled timing/price, partial/no-fill, later sale, pause, ambiguity, costs/settlement; funded due. |
| A04 | M2 / M4 | partial | Four installed Replay sizes, attributable action, repeats and cumulative proportional exits on verified lots; public completeness/live due. |
| A05 | When offered / M5 | partial | Independent and two-member pooled Shadow/replay, weighted and isolated competition; external concurrency unverified. |
| A06 | M1 / M5 extent | partial | Earlier Helsinki weekly rows + continuation on each family and scoped filters; Perps closed-lot/authenticated equity history unproved. |
| A07 | M1/M2/M4 | partial | Retained choice/terms/reason; supported settled simulated result; historical follower fills and natural eligible entry/exit open. |
| A08 | Optional provider only | unverified | Conditional; none offered. |
| A09 | M1/M3/M5 | partial | First/latest budget evidence and linked original draft+UTC ledger; synthetic expiry/revocation/collision. Actual permission and cross-device human return unverified. |
| A10 | M1 / [affected UI](product-interaction-requirements.md#required-check) | partial | Populated routes/interruption/scoped recovery; [rendered and human evidence](#interface-qualification) separate. |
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

- [Integrated Repository check](https://github.com/PolySia-Systems/PolySia/actions/runs/51310702251) passed on protected `5703fc3aaf98fc7a6045b61c2af1093c6905c183`, tree `ebe9c0280eed3f8c8a969c9a88cab1b950899232`: Linux disposable nontrading install, all required host/controlled-browser/installed-research/detached/backend/Shadow/execution/physical-recovery stages. Artifact `17655020924` ZIP SHA-256 `483e7f39a58d73173950295865dba73ac2cea27f8166a2230db3d1bbf96feb01`; release and recovery receipts bind source/image/lock/contract/assets and independent/chained restore, restriction retention and incompatible-restore rejection. Artifact retention is finite; keep required durable evidence rather than relying on green status alone. No claim for later revisions or owner installation.
- [Independent isolated execution review](https://github.com/PolySia-Systems/PolySia/pull/64), reviewed `da156a5`, tree `23f5de971f92bf2d289f84b328ff0ae7b64d2d87`, [required run](https://github.com/PolySia-Systems/PolySia/actions/runs/50044461242), schema 12, synthetic peers/transaction faults/installed browser/journal. Earlier unavailable correction/operator receipts are not independently reproducible; do not promote them to fresh acceptance.
- Use [exact candidate qualification](../POLYSIA_EXECUTION_SETUP.md#full-repository-check), actual entry and affected failure/effects/recovery. [Open gates](project-state.md#open-gates) remain separate.

## Research and discovery

### Buyer evidence and decisions

[Review](../tests/test_discovery_review.py), [history](../tests/test_discovery_history.py), [installed return](../frontend/tests/installed.spec.ts): first purchases, six three-place methods, matched event overlap/concentration, fixed selection/cash, source reconciliation, interrupted/changed wallet refusal and retry original review without save. Independent comparisons exclude linked purchases, preserve cash effects; affected contradictions withheld. Recheck current entry price/terms. No synthetic method superiority.

### Scheduled Predictions evidence

[Search/history](../tests/test_discovery_history.py), [limits](../tests/test_read_limits.py), [contracts](../frontend/tests/contracts.mjs), [Discovery](../frontend/tests/discovery.spec.ts): bounded schedule/expiry/retention, spare attempts, mutable-control vs immutable effect, interruption and same-grant recovery. Contradictory settled control rejected; invalid member/event withholds only dependent panel; tie/unranked/own replay valid. [Current operating parameters and owners](architecture.md#discovery-delivery).

### Automatic copy checks

Authorized nontrading workspace, opt in through [Buyer research](../README.md#find-and-revisit-a-trader). Dedicated existing directory outside checkout in `POLYSIA_RECORDING_DIR`, [read-only override](../deploy/discovery.compose.yaml) for app+worker: `docker compose -f compose.yaml -f deploy/discovery.compose.yaml`. Outside Compose set absolute `POLYSIA_DISCOVERY_RECORDING`. Authorized supplier atomically replaces `current.json`; mount grants no read permission.

UTF-8 `predictions-recording.v1` ≤1 MiB, ≤24 wallets, [input contract](../polysia/discovery_recording.py); monetary/quantity millionths, Unix ms; attributable SDK activity, source/event terms, order/transaction receipts, transfers/fees/rebates, inventory boundaries, pre/entry/delayed books and uncontested settlement. Completeness supplied, not leaderboard proof. [Trials](../tests/test_discovery_trials.py) cover 17 fields, fixed/share-for-share/one-second-delay runs, duplicate/reversed requests, linked/altered/incomplete/late/over-capacity evidence/expiry/recovery. 24 runs per grant incl. partial; identical retry reuses slots; one transaction log/fill across wallets, distinct logs may share order. Pass requires reconciled trader profit without rebates, independent matched events, best-event control and separate later comparable period; copy & delayed result net/downside/participation/best-event checks; correction invalidates affected prospective selection, evidence expires 21 days after window. Dispute blocks affected replay only. No predictive/financial permission.

[Cost](../polysia/discovery_cost.py): fixed deadlines (45 s missing-check allowance; first preparation), startup attempts/distinct first passes, upkeep/passing wallet observations; zero denominator unavailable; late outcomes don't change past counts; separate time/bytes/runs. Independent cold method needs cycle-relative `timing`, `available_ms` and per-method `requested_ms` for all/week/sample/settle/applicable wallet reads; missing clock or cache makes estimate unknown. [Browser](../frontend/tests/discovery.spec.ts) and [installed return](../frontend/tests/installed.spec.ts) validate same wallet/values, partial vs recorded, focus & original receipt recovery with no new search; no natural advantage or human/physical/funded proof.

### Using existing journals

[History](../tests/test_discovery_history.py): authorized nontrading QA `python -m polysia.shadow start-replay --leader ADDRESS --budget 100 --entry 4.04 --policy hold_to_resolution --start-ms START --mirror` for reference; replace `--mirror` with `--reference-run UUID` for follower. Send [recorded array](../polysia/shadow_evidence.py) stdin to `python -m polysia.shadow replay UUID`. Gap needs matched opportunities/terms/size; daily delta needs covered UTC interval and both balances; `covered_from_ms` to exclusive `source_ms`. Inventory-only [FillBatch](../polysia/discovery_measures.py) `predictions-fills.v1` below study limit on both capture processes. Preserve original check, focus and attributed result on retry without new search; withhold dependent contradiction only.

### Supplied Predictions study

Local nontrading only: `POLYSIA_DISCOVERY_STUDY` absolute path to one UTF-8 JSON object ≤512 KiB on participant capture; unset in normal use. [Study model](../polysia/discovery_measures.py), [producer fixtures](../tests/test_discovery_measures.py), [sample](../tests/test_explore.py), [browser input](../tests/study.json), [wire](../frontend/tests/contracts.mjs). Bound context/method/cost/terms/capital/half-open UTC window; issuer attests peer/event independence, uncertainty, complete opportunity manifest, attributed post-cost contributions/terminal marks, matched costs/missed quantities and opening proofs. Millionths, Unix ms. File stays local; scope/digest captured, missing/invalid/oversize/stale/future adds no value; no replay/admission or implicit provider read.

Check peer residual after removing strongest event/lower bound/count, midrank before tie-break, singleton unavailable. Matched distinct accounts require same decision/condition/basis and positive reference above quantum/error; latest 20 conditions based on first buys incl. misses, not late rebuy. Reconcile signed transfers/principal/fee/rebate once; net return needs flat boundaries, overlap distinct complementary outcomes/known inventory/positive simultaneous time, no intent inference. Invalid identifiable payload keeps manifest slot for duplicates; exact operands before display/sort. Unknown suppresses dependent measure only.

`python -m unittest tests.test_discovery_measures tests.test_explore`; [Discovery](../frontend/tests/discovery.spec.ts) Standard/Advanced same wallets/picks/sort/no search; leaderboard Differences independent; phone clear filter/inspection and exact signed/rounded values. **Test simulation** supplied evidence, **My copy** Shadow; no borrowing cohort/run/measure or view-triggered read. Separate from real performance.

### Evidence by decision

| Scope | Remaining boundary |
| --- | --- |
| A01, A06–07, A14–15 | [Public samples](api/selection-review.md) from bounded 21 Dec 2026 exercise: initial all/week boards, both-role trade page, selected standings/user pages, one increment with no event-time overlap. Sampled identity/subtotal only; no population, coverage, income, cadence, routine deep research or natural entry/exit claim. Consumed scope; no repetition. |
| A05, A07, A16 | Partial observed activity page, source order identity, cumulative series, terminal inventory and whole-period coverage need independent evidence. Attributable dispatch, compatible costs and prospective period needed for copy comparison. |
| E5 | Automatic/supplied controls distinct. Real positives for peer robustness, matched-cost/recent-condition gaps, net cash return and overlap, full histories/controls and unseen period remain open; no method advantage/calibration, E5 inactive. |
| A02–04, A09 | Dated choices and assessment through existing Builder; cross-device human return, matched individual/joint natural lifecycle open. |
| G00, Q01–02, A12–19 | Controlled schema 14 grant/history/admission/recovery and [exact CI](#evidence); no owner/Helsinki current installation, human/device/owner visual/funded evidence. |

Sample = overall Predictions, not topical/multiple families. [Source coverage](architecture.md#discovery-delivery); only supported Predictions terms copy. Real continuation and human verification in each family remain open.

## Interface qualification

### Discovery rankings and comparisons

Owner approved bounded Discovery direction, not blanket successor approval. [Discovery](../frontend/tests/discovery.spec.ts), [editing](../frontend/tests/editing.spec.ts), [component](../frontend/tests/components.spec.ts), [substitution](../frontend/tests/substitution.ts), [architecture](../frontend/tests/architecture.mjs), [destinations](../frontend/tests/destinations.ts), [operations](../frontend/tests/operations.spec.ts), [Shadow](../frontend/tests/shadow.installed.spec.ts) and [execution](../frontend/tests/execution.installed.spec.ts) prove same-wallet Standard/Advanced, stable attribution/sort/picks, exact signed units/volume shares, hidden-sort cue, sticky controls not exposing covered figures, long phone source and compare action, rejected reversed review and retry, original order, original clocks/valid days, keyboard/touch, interrupted refresh, filter clear/focus, dirty-discard recovery. Shared first focused Sheet opaque/stationary/attributed; architecture rejects aliased/raw control, wrong units, hidden recovery/missing destination with valid neighbor. Display-hold preserves record and original risk; passive updates no extra commands, reflow/focus on actual consumer. Follow [UI checks](product-interaction-requirements.md#required-check).

Visual decision 17 Dec 2026: Discovery Light/Dark at 1920 × 1080, 90% browser zoom, 125% scaling, protected `a952a6b33234efeea5f5080d7ab41d6fc5206036`, tree `c9632a046e9245e1d1f3b25ad4518ea5170650b8`. [Development integration & scoped independent review](https://github.com/PolySia-Systems/PolySia/pull/66) of Discovery, Builder/Wallets refinements not final owner approval. Rights/redistribution, authorized installed QA, real persisted return, physical phone, assistive checks, unaided newcomer and final visual/release verdict open. [Brand ownership](../brand/README.md), scoped reviewed Signal SHA-256 `5703d9dd338700d405cd6a5be7e21fbdf9e50d18c08d0767972fd8704a055f3c` not successor asset proof. No historical visual reference used for fresh design.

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

A02–05, A10–16. [Properties](../tests/test_shadow_properties.py), [cycle](../tests/test_shadow_cycle.py), [sales](../tests/test_shadow_sale.py), [joint decisions](../tests/test_joint_shadow.py), [Forward](../tests/test_joint_forward.py), [UTC ledger](../tests/test_joint_period.py), [execution](../tests/test_execution.py), [installed Shadow](../frontend/tests/shadow.installed.spec.ts), [installed execution](../frontend/tests/execution.installed.spec.ts) and [contracts](../frontend/tests/contracts.mjs): four worked sizes, boundary/fees/missing/adverse terms, cumulative allocations, partial/late/zero fill, shared funds/depth, aggregate over-approval; exact archived original trigger, terms, run/member and posting. Refusal and stale authority fence unsent work; lost reply original effect, not current state. Reopening/restart/pause/disputed settlement/correction, opening and closing checked independently, exact reports and retained evidence. [PostgreSQL](../tests/test_read_limits.py) and [cadence](../tests/test_worker_cadence.py) cover abandoned and committed admission, lost acknowledgement, cancellation, protected capacity, distinct refusal, unresolved lease/recovery, one charge/effect/no extra sends and healthy sibling. Actual permission, funded lifecycle, human and owner verdict separate.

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

[Registry](../frontend/components.json), [theme](../frontend/src/components/theme.css), [lock](../frontend/package-lock.json), [brand](../brand/README.md), [license](../frontend/LICENSE.shadcn.md) own current composition and notices; builds don't require shadcn CLI. Official [Base Nova dashboard composition](https://ui.shadcn.com/r/styles/base-nova/dashboard-01.json). Qualified Sheet comparison source at `b37b8de86abf8da35698ac8a0249118959330ed6`, SHA-256 `5816119da5f3468b0b91d2c65bcf6befe1d769b7867e236b9f18db83908581cb`, not original-byte provenance. [Graph](../frontend/tests/architecture.mjs)/[substitution](../frontend/tests/substitution.ts) shared ownership/positive-negative consumers; CI detached core absent assets and exact installed assets; no visual acceptance from automation. [Clean-tree rule](../AGENTS.md).

## Integrated Foundation checkpoint

Earlier protected Foundation `c3a8376020a8601250fadfd25d77c3490ae90e31`: recorded matching frozen tree, owner staged update and exact installed readback for that release only. Independent isolated workload `540f0df`: 12 polls across restart, two subscriptions, one primary fill, no retroactive secondary; no broader natural/capacity proof. Separate held restore preserved financial/history/selection/settings/pending IDs, rejected truncated, wrong-digest and incompatible inputs. Some earlier correction/operator raw receipts not recovered; no fresh acceptance. Use [current scoped evidence](#evidence) and [recovery](recovery.md).

### Core decisions and operating limits

[Architecture](architecture.md) owns current guarantees. Requalify affected boundary: scoped shared reads/identity/cursor, independent sibling and stale fallback; original preview/receipt and covering read, not mutable state inference. Retain compatible documented routes until actual deprecation/consumer proof. Narrow directory, indexed run identity, compact replay/immutable tape, durable capture 512-row bound, validated shared/independent reports and exact UTC boundaries; no speculative indexing/pooling without actual demand, loop ownership and maintenance fence. Keep transactional updates, fee/depth consumption, attribution, pending fence/recovery, readiness/diagnostics and independent held restore, both HTTP trust checks and guarded owner-volume repair. Actual disk reclamation and owner workload not measured. Keep stopped mutable-grant/client-authority/two-snapshot inference approaches retired; original receipts and identity determine effect. Historical task allowances and schema/public authorizations confer no new authority.

## Database qualification

A12–13, A17. Isolated PostgreSQL 18.7 and 19.0 paired fixtures preserved exact ledger results and held accounts; 19 used more WAL and had slower cached startup in the small trial. Cross-major sessions, archive headers and updates refused. Compatible 19 update and interrupted replacement retained hold, verified image and table fingerprints. This establishes bounded compatibility/recovery, not production throughput or general cross-major migration. Fresh 19, existing older release tools and [runtime and recovery](technical-baseline.md) remain authoritative. Do not carry old fixture timing as current capacity.

## Upgrade and qualification

[Runtime](technical-baseline.md), [recovery](recovery.md) and [qualification](../POLYSIA_EXECUTION_SETUP.md#full-repository-check): recheck exact wheels/image/lock/protocol/public scope and native calculation, compatible schema and independent held restore. Preserve original choices/revisions/funds/obligations and restrictions through interrupted update. Separate installed, independent, owner and required check. No new migration, private/public campaign or funded grant.

## CI qualification trial

The [workflow](../.github/workflows/ci.yml) must finish every scheduled job and cleanup. The browser job checks installed assets, controlled samples, Research and persisted appearance. Backend owns the headless image, all Python tests and installed API samples. Decisions keeps Replay and Execution in order on one database. Recovery uses fresh storage. No job authorizes Live. The receipt binds the run, attempt, revision, application and test images, inputs, installed files and native results. Missing, stale, duplicated or incomplete evidence blocks Repository check.

Before switching the default, compare ten matched pairs on identical inputs. Require at least 25% lower median elapsed time, no higher p90, no new intermittent failures, no lost guarantees and independent review. Include queue time, runner minutes, transfer volume and recovery cost. Replay known faults and compare successful revisions by identity. Revert to serial and rerun on any missing protection or isolation failure.

[Integration evidence](../POLYSIA_EXECUTION_SETUP.md#after-a-merge) must refer to the unchanged archive and image from a successful full PR check. The original build retains its revision. Repository check rejects incomplete work and cannot qualify a new build from integration or documentation evidence.
