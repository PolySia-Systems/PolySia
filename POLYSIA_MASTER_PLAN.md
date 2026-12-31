# PolySia — Master Plan

**Product requirements and decision boundaries.** Start with [current state](docs/project-state.md), [acceptance evidence](docs/acceptance.md) and [repository instructions](AGENTS.md). Use [architecture](docs/architecture.md) for implementation ownership, [runtime](docs/technical-baseline.md) for qualified technology, [interaction requirements](docs/product-interaction-requirements.md) for the UI, and [execution](POLYSIA_EXECUTION_SETUP.md) for the engineering workflow. Each owns its subject; the plan defines required outcomes, constraints and dependencies.

## 1. Purpose and authority

Build an understandable, operable Polymarket discovery and copy-trading product. Optimize user value, time to verified outcomes and lifetime cost. Owner defines scope and external/financial authority; no plan, tool or agent grants permission. Choose the simplest justified method. Resolve changed decisions at their owner with evidence and needed approval.

Reconstruct **verified disposable** QA/development state from schema and fixtures after isolation and recovery access checks; never discard real records, obligations, required evidence, source notices or unrelated resources. Remove retired implementation and exclusive consumers/artifacts after surviving guarantees are proved. Distinguish requirement, revisable default, selected baseline, candidate, hypothesis, documentary and observed evidence. Maintain one plan/backlog.

## 2. Product outcomes and scope

Initial audience: one eligible user of a self-hosted web workspace; preserve independent account identities and incrementally deliver multi-account management.

| Outcome | Required value |
| --- | --- |
| Discovery | Find real relevant traders, understand and compare attributable evidence, save and carry selection into a draft without trading key or engine. |
| Beginner route | Budget/policy/holding preference → explained feasible shortlist, no-match or insufficient evidence. Check minimum/liquidity/terms/delay/exits; retain budget, deliberate filters or comparable simulation, never silent relaxation or forced extra funding. |
| Builder and Shadow | Configure, understand, save and manage a bounded copy template; complete supported simulated lifecycle. |
| Account | Verify intended account and scoped permission, recover/revoke without losing work. Not prerequisite to public exploration or simulation. |
| Live | Separately authorized bounded actual order/fill/cost/stop/recovery proof; no permission from plan. |
| Continuing use | Durable selection/configuration, separate accounts, coordinated parallel runs and self-hosted maintenance. |

Assess user usefulness, engineering correctness and follower economics after costs/risk separately; obtain human feedback early. Generic programming, every wallet/venue, complete historical backtesting, native apps and SaaS billing not initial prerequisites.

### Discovery coverage and interpretation

Predictions, Perps and Combos belong to intended discovery; viewing, analysis, simulation and execution qualified separately. Do not hide supported public data because trading unsupported. Combos multi-outcome, not joined Predictions/Perps; family differs from topic. Display defined metric/unit/period/time zone/activity/scope/source/observation/coverage. Rank distinct from copy feasibility; declare wallet/person scope, sort and return denominator. No unexplained probabilities/intervals or missing values as known. [Current source meanings](docs/architecture.md#discovery-delivery) and [coverage](docs/api/selection-review.md).

### Data delivery contract

Official sources first; alternatives need measured benefit. Provider search/lookup beyond loaded rows; label local filters. Honor pagination, query-bound cursors, ties/unranked, deduplication and actual completeness; page count not total. Cache/share compatible evidence within access/billing, bound retrieval/rates/retention, preserve scope/age, stop/resume long work, distinguish empty/partial/unavailable/zero; reject late results. Recheck material contract drift with bounded reads, never auto-change source/history/live components. Determine smallest justified historical sample, unavailable/uncollected inputs and needed provenance; no general archive. If chain path chosen verify delivery/reorg behavior. Recover gaps/corrections without historical catch-up. Normalize participant-relative action and attributable identity before sizing; reconcile aggregate/split representations preserving both watched participants; no fabricated order ID, inversion or token-transfer/split/merge/redemption as trades. [Owner](docs/architecture.md#discovery-delivery).

## 3. Application identity and Account Connections

The private installation must identify itself before sign-in. A short-lived owner session permits workspace use. For Live, request an existing owner-controlled Deposit Wallet in Accounts and enter its owner credential only in the verified launcher. Keep delegated and independent reads separate. Carry the selected trader into a saved revision and review a bounded mandate for fixed or later eligible outcomes. Automatic copy requires explicit approval and expires independently of panel access. Ask for the minimum evidence, disclose the credential's actual power and clear transient values. Recheck the grant and wallet at every boundary. No registration, new grant, implicit funding or financial authority follows from successful authentication.

Login, public watch, trading wallet, signer, permission and readiness are distinct; Account Connections owns authorization/verification/recovery, not strategies or economics. Require actual intended wallet and grant scope/expiry (cancel permission exceeds read-only); different test account, login or adapter not proof. No default manual key copying, unproven one-click claim or root-key workaround.

Preserve identity, selections, draft and navigation through rejection, interruption/expiry and reconnect. Verify actual trading wallet, available cash/equity definition, positions, scope/freshness; name/switch/manage, count underlying funds once, disclose missing/excluded/stale accounts. Rotation preserves one account, history, reservations and deliberate pauses; no duplicate grants/funds/resumption. Persist original operation identity; reconcile ambiguous consent before retry, reject changed scope. Revoke without waiting for closure; expose ongoing obligations/lost control and verified provider routes. Application limit not provider maximum loss; no custody/transfer subsystem. [Account contract](docs/architecture.md#public-wallets-and-account-authority). Secrets protected, never Git/logs/arguments/chat/screenshots/ordinary exports.

## 4. Architecture: clear ownership with a small operational footprint

Default one modular self-hosted application, supervised worker and relational workspace. No speculative services, broker, duplicate database or mandatory runtime LLM. [Architecture](docs/architecture.md) owns implementation. Follow the [runtime pins](docs/technical-baseline.md) and [storage compatibility rule](docs/recovery.md#match-the-release-before-recovery) for existing stores and major transitions.

### Authority for important facts

Repository owns intent/code/decisions and reproducible evidence references; durable workspace owns operational financial records; protected storage owns secrets. Clean checkout explains restoration, not private DB/credentials. Retain small redacted evidence and necessary artifact identities/hash/location. One spending authority; source evidence/provenance and uncertain facts; stable observation → strategy/run → intent/order → fill identity; idempotent replay, outside activity and corrections. Shared observation never deduplicates distinct runs.

### Workload and resource control

Bound concurrency, queues, deadlines and provider use; protect active control/reconciliation/execution from discretionary work; no locks across provider wait. Report actual configured/tested capacity/limiter, deferred/expired work and gaps (missed check != proven missed trade). Recheck current authority, pause, price, freshness and capital before sending. Entry pause fences unsent increases, not reconciliation or authorized reduction/cancel. Unknown request is not fresh retry. [Admission owner](docs/architecture.md#decision-rights).

### Component lifecycle and replaceability

Independent viewing/research survives optional engine absence; report dependent availability. Prove absent → enabled → disabled/removed → reconnected. Stop new work, reconcile or explicitly transfer obligations, retain readable history and deliberate holds; removal doesn't close positions, reinstall doesn't start trading. Narrow replaceable boundary, not universal plugin platform or second engine. Qualify changes/migration; remove exclusive paths without losing shared resources.

## 5. NautilusTrader V2: selected foundation and qualification

Selected released Nautilus 2.x execution/risk/simulation, compatible official Polymarket SDK for supported reads and account workflow. Sole native submission; product owns observations, copy policy, account grant, durable intent/reservation, attribution/accounting/reconciliation and user outcomes. Engine cache and scoped results not durable wallet truth. [Exact artifacts and upgrade gates](docs/technical-baseline.md). No generic custom engine/order manager/fill simulator without demonstrated upstream gap and total-cost comparison.

Prerelease development/Shadow not real-capital readiness. Funded experiment on prerelease needs separate upstream assessment, scoped owner approval, limits, independent review and permitted executor. Keep independent research/replay/Shadow moving if blocked. Reopen qualified baseline on material evidence; compare config/API, adapter, upstream fix, wait and replacement incl. migration/validation cost. Record decision; no silent V1 downgrade, runtime branch change or substantial fork.

## 6. Bounded integration proof and system validation

| Proof | Outcome |
| --- | --- |
| Foundation | Supported installed/imported artifacts, credential-free SDK read plus installed-adapter metadata, simulated attributed event → durable approved intent → order/fill/result; no unsupported owner-key fallback. |
| Faults and financial lifecycle | Duplicates, ambiguous submission, partial/late fills, storage failure, restart, expiry/rotation/revocation, outside activity, fees and remaining obligations reconcile with exact money and no duplicate effect. |
| Performance and cost | Time/source availability → observation → decision → submission → result; separate missed opportunities, exclusions, fills and costs. Locate first failing prerequisite; earlier quote cannot prove later executability. Measure real integration/debugging/upgrades/operation/resource cost, not synthetic time-saved claims. |

Comparisons state comparable population/window, sample, misses/denominators and gaps. Separate request latency, delay, freshness, availability and coverage; received-event percentiles exclude misses, shared underlying evidence is not independence. Bounded authorized probes, dashboard stored results, paid sources inactive until approved; routing only demonstrated benefit. Controlled/replay first, actual provider-dependent claims need real evidence; retain representative input/arrival clocks/order/fees and gaps, not just recorded decisions. See [execution invariants](docs/architecture.md#strategy-and-execution) and [acceptance criteria](#11-acceptance-and-evidence-record).

## 7. Reuse policy for the rest of the product

Before substantial new work compare existing code, tools, official upstream releases (including suitable prereleases), components and skills. Exact-version capability, compatibility, license/notices and restrictions; smallest discriminating task, not popularity. Compare lifecycle development, inference, installation, maintenance, validation, operation, recovery and migration cost/risks. Adapt native capability first; implement distinctive gap only. Independent review challenges consequential choices, routine work proportional. Reopen settled choices only on material evidence. Keep deterministic core available during AI outage; optional optimization/statistics/authoring requires measured value, data, simple control and replaceable policy. Prefer established login/API/scheduler/diagnostic libraries, product owns authority and recovery. [Runtime](docs/technical-baseline.md) · [execution](POLYSIA_EXECUTION_SETUP.md).

### Product design and everyday settings

Build one adaptive desktop workspace with distinctive contemporary design, precise financial typography, clear hierarchy, spacing and feedback. Use plain English and keep strings, formatting and time zones separable. Follow [DESIGN](DESIGN.md), [composition](docs/architecture.md#composable-ui-architecture) and the [interaction and accessibility checks](docs/product-interaction-requirements.md#required-check) on representative tasks in normal and degraded states. Obtain owner direction/approval, protect editable assets/licenses. A limited-English newcomer must find saved work unaided, predict effect and explain result/safe next step after interruption; give goal in preferred language without translating/coaching, record assistance/errors/time/effects separately from provider delay/consent. Independent rendered, human and owner verdicts distinct.

One vocabulary/helper per domain concept. Everyday settings typed scopes/units/basis/authority/effective timing, validated durable revisions, explicit choices/defaults/overrides, no release to change supported setting. Separate presentation/deployment/secrets/risk. Limits intersect; define percentage/loss bases/costs/flows/reset/action, preview consequences, reject stale writes. Tightening affects unsent work; rollback new prospective revision, not erase fills/consumed authority/holds/revocation. Appearance never resets trading. Typed feature flags cannot grant authority. Single effective executor or equivalent fencing; restored/developer/reviewer instances nontrading. Shared scheduling/heartbeat lifecycle: heartbeat may arm key-wide cancellation, not harmless diagnostic; transfer/reconcile shutdown responsibility.

### Optional data providers: value, connection and consumption

Trading Accounts ≠ Data Providers. Qualified bounded Feeds vs continuous Goldsky replication only with comparable measured coverage/freshness/cost/effort; no generic platform. Save/unverified, verified/inactive, active separate. Bound paid verification, minimum server-side credential (Feeds not management token), no deploy/key rotation/payment fallback. Explicit consumption scope/budget; provider credit/cost only if verified, else unavailable/local labelled estimate and billing link; local limits not invoice guarantee. Disable new requests, reconcile managed remote workload or disclose owner action/residual charge; key removal not remote stop. Baseline independent of provider.

## 8. Strategy Builder, simulation, and Live

### Build, understand, and manage

One versioned definition for validated edit/preset/preview/execution. Configure supported leader/markets, timing/entry, sizing, policy/exits/risk with preserved identity. Save/reload, duplicate distinct draft; incompatible/missing terms explain refusal, controls must affect behavior. No silent retarget/revision of running work/positions. Preview neither forecast nor permission. Show actual name/mode/account/run/revision, status, budget/commitments, exposure, costs/basis, skip/actions and configured/tested capacity; waiting isn't failure. Returning user sees interval result vs flows/costs/exposure; scoped deduplicated notices from existing records. Changes to recorded assumptions require attributable comparison/action; missing or recent losses not deterioration. Suggestions never retarget/enlarge authority. Notification outages don't disable controls.

### Policy meanings that must stay explicit

| Choice | Guardrail |
| --- | --- |
| Markets/time | Verified IDs/tags and observable clocks/state; scheduled end, resolution and redeemability separate. |
| Sizing | Fixed/explicit minimum when supported; actual precision, fees, trading vs reward minima; unaffordable skips. Distinguish source order vs incremental fill and cumulative sizing/minima/cap; split/batched/overlapping evidence cannot multiply allocation. Unknown basis blocks mode. |
| Price/liquidity | Leader adverse deviation vs follower slippage distinct; reference, clock, price/depth, spread/impact; zero tolerance can skip, unchanged price not necessarily stale. |
| Repeats and exits | Define repeats, partial exits, reversals, combined trigger priority/size and threshold/cost basis. Coordinate remaining exposure; trigger not guaranteed fill. Distinguish venue vs monitored condition. Proportional reduction needs prior inventory or copied-lot denominator; explicit fallback/skip, never unrelated holdings. |
| Risk/resolution | Preset inspectable numbers, account limit, no guaranteed loss. Explicit whole stake at risk only suitable unleveraged predictions, not Perps. Hold through resolution deliberately incl. redemption/owner duties. |

Multi-leader exposure/concentration assessed by common event/outcome; rank not diversification. Instrument, policy, budget and execution technique distinct; no unsupported leg.

### Independent runs and financial truth

Keep the wallet-wide statement separate from signer history and each mandate. Preserve exact units and correction evidence. A copied action binds its leader and strategy to the source occurrence. Manual instructions have their own identities. Both paths share the wallet lock and final admission. An immediate buy can authorize a maximum quote spend plus bounded fees with a price limit. Refuse an unsupported hard quantity cap. A better price can increase received shares. Preserve unexpected fills as disputed evidence and withhold further exposure until reconciled.

Fixed run mode/attribution. Independent simulations share observations but not funds/results; joint simulations share cash and finite depth. Live starts fresh reviewed config/current permission, no simulated capital/positions/actions/claims. Actual concurrent runs share wallet assets and coordinated spend/exits; reconcile scoped run effects, outside activity and venue aggregate. Reject unsupported overlap; strategy budget not custody.

Complete entry/reduction/exit, applicable settlement and return capital. No automatic catch-up. Later observations can supersede unsent entry, not erase pending/late fills. Exact signed assets, cash flows, reservation, fees, exposure, marks and estimates distinct; never unknown-as-zero/double-count embedded costs or already-net fees/funding; realized vs conditional rewards, follower basis, timestamp conversion and explicit capital denominator. Audit journal/corrections, disputed/exceptional settlement without invented exits. Deeper Perps requires instrument-specific margin/notional, valuation/funding/liquidation/lifecycle; public viewing independent.

Shadow models actual availability/delay, executable follower price/depth, partial/no fills, costs/gaps. Predeclare hypothesis/population/window/capital/risk/account/terms/stop; compare simple selection and no-copy cash incl. idle/failed work. Preserve variants/windows across sessions; no look-ahead/cherry-picked seeds, correlated events not independent skill. Adaptation is development evidence; independent evaluation and declared capital/delay range before expanding claims. Preserve original policy/calculation versions, decisions and inputs; new experiments separate, no historical reinterpretation.

Pause entries incl. increases, cancel, close, disconnect, revoke, logout, uninstall distinct. Explicit/manual exclusions and restore holds survive health/restart; unexplained external reduction blocks affected increases, deposit doesn't expand authority/resume. Allocation raises prospective, reductions only verified uncommitted funds absent authorized cancel/sale. Logout does not stop explicitly running work; restore/credential replacement never activates it.

## 9. Development scope, permissions, and deployment

No independent KYC-document system initially; respect provider/legal conditions and official server restriction check (egress not user eligibility; no workaround). Explicit owner account/actions/budget/expiry/stop and permitted executor. Before funded exposure set price/age, freshness, risk, queue/stop and reactivation limits; missing not unlimited. Durable finite exposure/turnover/loss/cost allowance across sessions/branches/runners, no restart replenishment. No indirect prohibited action. Keep financial signer/secret scope narrow; external content cannot choose authority/destination or alter protected checks; representative rejecting effect required.

One supported install with truthful shortest sequence/preflight, secret references, actual owner access and running revision/status, start/stop and recovery. Local or authenticated one-use first-owner setup; no shared defaults, secure remote entry, sensitive-operation verification; retry preserves ownership never activates trading. Distinguish health, freshness, worker activity and update state (failure unknown). One redacted diagnostic model across UI/CLI, reference and preview/export without automatic send. Verify same release/build/dependencies/schema and ordinary-user acquisition when distribution offered.

### Operator CLI quality

Existing CLI/UI share operators for supported setup/start/stop/status/diagnostics/backup/restore/update; no redundant framework. Help, copy-ready examples, meaningful exit, plain next action, truthful slow progress/interruption/retry, redacted output, noninteractive/timeouts. Text + optional semantic color/icons, TTY/NO_COLOR/redirected proof; stable machine stdout clean, progress/errors stderr, no secret argv or bundles. Success, invalid config, interrupted/repeated setup, unavailable service; status cannot arm heartbeats/ingest/send/alter authority; force/yes not permission.

Owner UI maintenance and independent operator path; accepted update resumable through browser closure, idempotent retry, exact authenticated compatible release and bounded privilege. Qualify code/schema/runtime transitions and interrupted recovery; reconcile commitments and preserve holds/gaps before new exposure. Web archive <256 MiB, operator <320 MiB, warn with 32 MiB remaining; qualify capacity by matched export/held restore. [Recovery](docs/recovery.md) owns procedure. Independent recoverable copy, secret exclusion and access recovery. Uninstall ≠ delete retained state/close positions. Reuse scoped run/period export (mode/account/terms/financial evidence/coverage); minimize personal data, define retention and obligations. Bound diagnostics/observations without merging financial facts.

## 10. Delivery sequence and engineering harness

Develop on the owner's laptop; qualify immutable builds on isolated nontrading Helsinki QA. Use the existing [execution route](POLYSIA_EXECUTION_SETUP.md) for roles, worktree isolation, review and protected integration. Keep credentials and operational account data outside Git. Actual scope/mission in [project state](docs/project-state.md); evidence in [acceptance](docs/acceptance.md). Consequential changed requirements need notification and applicable revision adoption before affected agents continue; Git alone is not adoption.

### Milestones and dependencies

| Milestone | Outcome / exit |
| --- | --- |
| M0 — Foundation | Actual host/repo/instruction/tool identity, locked selected runtime, public SDK response and installed-adapter metadata, simulated intent → engine → result, clean schema/restart/write-failure, browser/log access and independent fresh-session handoff (G00 and §6). No funded action. |
| M1 — Useful discovery | After shared foundation: real Predictions search/ranking/evidence → retained selection → inactive editable draft/faithful preview. Bounded owner direction before broader UI; installed owner task, accurate scope/metrics, restart, accessibility, human status; no key. |
| M2 — Supported Shadow | One complete template/leader entry, reduction/exit, settlement & capital return. Exact cost/authority, real policy effect, partials/duplicate/pause/failure/recovery; no unqualified return claim. |
| M3 — Existing-account integration | Route feasibility from M0/M1, separately qualified intended wallet connection/scoped consent/read/reject/expire/revoke/recover alongside M2; another wallet/key not proof, no funded permission. |
| M4 — Funded proof | Due M2/M3, current engine qualification, exact account/limits/expiry and permitted executor. Separately authorized bounded actual fills/cost/reconciliation/stop/recover and independent review, not profitability. |
| M5 — Intended breadth | Complete declared families, independent accounts, coordinated runs and self-hosted maintenance. Qualify applicable §11 outcomes, expose remaining unsupported deeper execution. |

Blocked engine/account work does not prevent independent useful discovery; maintenance can precede funded proof without closing funded gate. No milestone silently changes scope. First operational target one supported account/leader/template through Shadow and separately authorized Live.

### Bound effort and continuation

Set the outcome, boundaries and evidence that decide success. Routine work can use the current task and checkout directly. For substantial or delegated work identify due IDs, revision, owner, scope, environment, allowance and stop. Choose tools within those limits. Default checkpoint 30 minutes; 90 cumulative minutes for an uncertain integration investigation, with reason for a different bound. After three same-cause attempts without new evidence, change method, isolate or escalate. After two substantive correction rounds leave the same obligation/failure unresolved, stop that approach (earlier if disproportionate). Handoffs, new evidence variants, sessions and renaming do not reset cumulative time or rounds. Report spent/unknown consumption, blocked criteria and smallest different next step. Further rounds on the stopped approach need explicit owner authorization. Continue independent or materially different bounded work within authority. Preserve the stop and invalidators in current task; use healthy and deficient/previously unseen cases to compare against baseline before retiring superseded paths. No implied paid budget.

Use independent risk-proportionate review for consequential proposals and candidates; test a specific revision with exact environment/artifacts and raw evidence, not a persuasive expected answer. Recheck changed scope after integration. A relevant failing, missing, canceled or skipped required check cannot authorize acceptance. A model, read-only instruction or CODEOWNERS label is not a security boundary; document limits and use a trusted integrator. Follow [fresh-context qualification](POLYSIA_EXECUTION_SETUP.md#qualify-the-harness) for consequential replacement, recovery or harness changes. Separate worktrees and actual test namespaces/permissions; one owner for shared schema, locks, financial contracts and deployment. Use only separately authorized durable observation with justified retention and resource allowance.

## 11. Acceptance and evidence record

Requirements fall due when the capability is offered. The IDs below own acceptance criteria; [Acceptance](docs/acceptance.md#requirement-map) indexes observed status and scope, and [current state](docs/project-state.md#open-gates) owns remaining release/authority gates. A partial independent capability never closes the intended broader outcome. A failed/missing/skipped due critical check blocks acceptance. Preserve financial, permission, recovery and independent review requirements.

Test claims proportionately with a relevant rejecting example and valid neighbor; a check passing both inadequate and improved behavior does not prove improvement. Preserve equivalent outcome protection when retiring implementation-specific checks. Record ID, command/journey, exact candidate/environment, build/dependency/configuration identities, observed result, durable evidence, reviewer and limits in the current record. Separate documentary, controlled/replay, provider-connected read, sandbox, funded and human evidence; implemented, accepted, integrated, installed and operational are different. Use verified existing evidence only for its applicable scope. Judge improvements by time to accepted outcome and correction cost.

| ID | Observable evidence |
| --- | --- |
| **G00 — Fresh foundation** | Actual repo/host/artifacts; §6 and [runtime](docs/technical-baseline.md) proof: credential-free SDK read, distinct installed metadata, simulated intent/result, clean schema/restart/write failure. Reproducible commands, tool/skill discovery, browser/log access and independently verified stop/resume/handoff/adoption; rejecting example without expected verdict. Full financial acceptance when due. |
| **Q01 — Brand and rendered quality** | Owner-approved reviewable direction/assets/notices, shared conventions and real decisions through layout transitions under §7 and the [required check](docs/product-interaction-requirements.md#required-check). Human evidence separate. |
| **Q02 — Operator CLI** | §9 help/output/progress/error/noninteractive/recovery for real commands; no planned command masquerades as available, no hidden financial effect. |
| **A01 — Real discovery** | Real trader search/scope/period, attributable evidence, compatible comparison, save → draft without signature; budget/policy beginner path explains feasibility/no match/insufficient evidence without budget change; equivalent source rank/metric agreement or explained discrepancy. |
| **A02 — Builder and run lifecycle** | No wallet re-entry, edit/save/reload preset with true preview/effect; incompatible refusal; independent duplication/run; revision and Shadow→Live preserve state boundary, wait distinct from failure. |
| **A03 — Policy edge cases** | Unaffordable minimum, missing timing, zero tolerance explain non-entry; repeats, partials and simultaneous exits cannot duplicate/exceed attributed exposure incl. late fills. |
| **A04 — Source action and sizing** | Representative participant-relative/complementary/aggregate action; splitting equivalent execution cannot multiply allowance/independent evidence. Unknown source-order/inventory cannot fabricate exit/sizing. |
| **A05 — Concurrent strategies** | Independent Shadow capital separate; joint simulated cash/depth shared; concurrent Live shared spending, attribution, exits, concentration, run-scoped dedup and pause/change scope; unsupported overlap refused. |
| **A06 — Coverage and search** | Reach beyond loaded page by continuation/lookup; position page not total; visible source ceilings, unsupported periods and unavailable history. |
| **A07 — Ranking versus copying** | Unsupported activity viewable; supported simulation/execution subset explicit; rank not reproducible copy performance. |
| **A08 — Optional provider lifecycle** | Tested key inactive without recurring consumption; activation authorized scope, disable stops local and verifies managed remote stop or blocked owner action; residual charges visible, missing billing != zero. |
| **A09 — Returning user and accounts** | Restore identity, durable settings, account and selection in another authorized desktop browser or host without retargeting. Distinguish results from flows, costs and exposure. Attribute changed assumptions and explain when to review, wait or obtain missing evidence. Reconnect without double counting equity or presenting incomplete totals as complete. |
| **A10 — Failure and interface continuity** | Label the last valid state and safe next action. Preserve selection through late results. Verify accessible discovery and configuration on real tasks, including charts, readability, focus, status and consistent identity assets and styling across offered themes and sizes. A novice understands consequences and distinguishes rank from suitability. |
| **A11 — Everyday configuration** | Valid changes persist restart/update, invalid/stale reject; coherent revisions, pending adoption, intersecting limits, tightening unsent work. Rollback no consumed allowance/fill/pause/exclusion/revocation erasure; appearance no reset. |
| **A12 — Operator journey** | Actual README on fresh authorized host, prerequisites, protected setup/reentry/access/running artifact, interruption progress/recovery; failed update unknown, reference redacted evidence; ordinary acquisition if publicly offered. |
| **A13 — Component removal and return** | Independent functions/history without engine, stale owner/restored clone fenced, reconcile obligations/remove exclusive resources, preserve identity/pause on reconnect; scoped heartbeat/shutdown if used. |
| **A14 — Load and pause** | Declared load incl. interactive analysis and slow source, no protected starvation, bounded consumption/visible defer/expiry; pause blocks queued entries, preserves reconciliation/authorized cancel/reduction, broader stops defined. |
| **A15 — Data recovery and comparison** | Gap/duplicates without old trades, measured sustained gaps; incompatibility vs transient failure under adapter checks; source comparison misses/denominators; equivalent inputs full policy and historical meaning. |
| **A16 — Financial evidence and export** | Run/period settings, actual units, corrections, costs, open/settled reconcile export/UI; not cumulative/person mistaken for period/wallet; selection claims include controls/conditions and complete tried history. |
| **A17 — Update and host loss** | Browser closure/reopen during support update and failure recovery; late result survives without duplicate submission; clean replacement restores state/independent storage/needed credentials/readiness before exposure; disposable fixture reconstructs without transfer. |
| **A18 — Execution continuity** | First task finite/observable; safe stop/resume or blocked handoff, fresh authorized session finds canonical vocabulary/commands, evidence, unresolved action and milestone owner dependencies. |
| **A19 — Trusted acceptance and input boundaries** | Actual candidate/authorized evidence; failed/missing/skipped cannot pass; representative malicious external content cannot change financial authority; parallel isolation protects state and other changes. |

The supported financial lifecycle includes correct account/network, rejected/interrupted grants, reconnection without duplicate accounts/money/grants, durable allocation/intent, uncertain and partial/late fills, outside activity, expiry/revocation, remaining orders, pauses/exclusions, rollback without replenishing consumed authority, actual costs, exact units, independent account scope and clean install/update/recovery. These are required outcomes, not substitute tests for the IDs. Classify results verified, partial, failed, blocked, unsupported or unverified. A connection is not a trade; automation and agent judgment are not human testing.

## 12. Conditional scope

Main scope: declared discovery families, usable Builder, supported Shadow/Live, independent accounts, coordinated runs and self-hosted maintenance. Below are conditional options, not assignments. Before activation prove user outcome, value, dependencies/cost, authority and acceptance; update the owning contract.

| ID / option | Activation / required additional proof |
| --- | --- |
| E1 — Managed SaaS/multi-user/billing | Real distribution demand; stable workspace/financial identity, API/jobs/notification isolation, support economics, privacy, commercial/provider obligations, exit and exposure. |
| E2 — Additional languages | A demonstrated language barrier limits use. Keep domain, API, text and formatting separable. Verify translated tasks, authentication and maintenance in the target language. |
| E3 — External notification | Actual unattended-use need; reuse incidents, one channel, privacy/delivery/dedup/rates/preferences; failure independent of controls. |
| E4 — Owner appearance/project visibility | Repeated branding/comprehension cost; reuse tokens/revisions/current-state records; bounded preview/publish/restore, no arbitrary executable styling/trading reset/parallel dashboard truth. |
| E5 — Advanced selection/portfolio/research | Measured baseline gap and sufficient data; versioned policies, representative controls/export, explainable measured benefit/cost/uncertainty; dedicated backtest/spread UI/reselection only real value, churn and existing-position rules. |
| E6 — Additional execution instruments/venues/wallets | Demand plus supported permission/protocol, identity and adapter; complete financial/recovery lifecycle incl. all legs. Existing discovery families not optional. |
| E7 — Copy existing holdings/redemption | Owner need, verified route/starting inventory/settlement, opt-in sizing/permission/recovery, no accidental catch-up or withdrawal authority. |
| E8 — Adaptive capacity/infrastructure | Measured bottleneck/lifecycle cost; preserve bounded work/provider/execution/ownership. Compare useful throughput, cost, recovery/removability; extra services/indexing/managed runtime same financial contract. |

Capital/delay sensitivity is due for expanded performance claims, not mandatory optimizer. Custody/automatic funding/withdrawal separate product/authority decisions. Partial prototype not completion of supported lifecycle.

## 13. Sources and evidence limits

Verify mutable upstream contracts for affected choices: [qualified artifacts](docs/technical-baseline.md), [selection research](docs/api/selection-review.md), [ranking](https://docs.polymarket.com/api-reference/boards/get-the-trader-leaderboard), [Perps OpenAPI](https://docs.polymarket.com/api-spec/perps-openapi.json), [profile statistics](https://docs.polymarket.com/api-reference/wallet/get-a-users-profile-stats), [search](https://docs.polymarket.com/api-reference/search/search-markets-events-and-profiles), [wallet authorization](https://docs.polymarket.com/trading/wallets-auth), [orders](https://docs.polymarket.com/trading/place-orders.md), [order management](https://docs.polymarket.com/trading/manage-orders), [order updates](https://docs.polymarket.com/trading/realtime-order-updates), [market constraints](https://docs.polymarket.com/market-data/market-details.md) and [resolution](https://docs.polymarket.com/concepts/resolution.md). Documentary claims alone do not prove installed behavior, performance, actual authority or product/economic outcome.
