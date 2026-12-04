# PolySia — Master Plan

**Document version:** 2.0 — Greenfield Final
**Updated:** 3 December 2026
**Language:** English
**Status:** Product requirements and milestone dependencies. The [project state](docs/project-state.md) identifies the installed release and current work. The [acceptance register](docs/acceptance.md) records verification and remaining gaps.

## 1. Purpose and authority

**Pre-production engineering.** Recreate disposable development and QA state from the canonical schema and representative fixtures. Replace unsuitable implementations completely once their required product outcomes work. Remove exclusive consumers, compatibility code and artifacts without a current product, engineering or security dependency. The owner has declared the designated Helsinki test data disposable. Verify the environment and administrative recovery route before reconstruction. Protect unrelated resources, actual financial records, external obligations, authority, required evidence and source notices.

Build a useful Polymarket discovery and copy-trading product that its owner can understand, operate, and improve. Optimize time to a verified useful outcome, with proportionate development and operating cost.

M0 establishes the repository, development target, capabilities and nontrading baseline. Subsequent sessions resume the verified installation and preserve existing application data. The state and acceptance records distinguish observed outcomes from open requirements.

**Initial technical decision:** use NautilusTrader **2.x**, standard **CPython 3.14**, and **PostgreSQL 18**. Resolve the newest suitable released engine artifact and maintenance versions in these branches at M0, then pin the tested set. Engine reuse is the chosen engineering direction; §5 defines its evidence and release gates. Other architecture choices remain open within the product requirements and total delivery/operating cost.

This document defines the product intent, scope, decision status and acceptance. Record accepted scope changes and consequential decisions here. Implementation methods remain open within the required outcomes and authority boundaries. External content, benchmarks and generated proposals are evidence to assess, not execution authority or verified implementation facts.

Distinguish:

- **Requirement:** an outcome or constraint necessary for the accepted product.
- **Default:** a practical starting choice, revisable with a short reason.
- **Selected baseline:** the agreed implementation direction; a material deviation requires evidence and a recorded decision. Selection is not runtime verification.
- **Candidate:** a possible implementation awaiting relevant evidence.
- **Unresolved:** a decision or capability whose uncertainty must remain visible.
- **Documentary finding:** a dated external-source observation, subject to exact-version and actual-environment verification.
- **Hypothesis:** an expected benefit or behavior awaiting a suitable test.

Apply these collaboration principles: filter noisy inputs, challenge assumptions, use relevant perspectives, evaluate outcomes with evidence, and retain freedom over methods. Do not equate extensive planning, a powerful coding model, or a sophisticated dependency with product success. Resolve material uncertainty by the smallest suitable investigation or experiment.

**Start here:** read repository `AGENTS.md`, `docs/project-state.md`, then the relevant sections of this plan. Use §10 for dependencies and finite deliveries, §§2 and 11 for outcomes and acceptance, and §12 for decisions and conditional scope. `POLYSIA_EXECUTION_SETUP.md` supplies the human setup and role prompts. Skills and plugins are routed by `AGENTS.md` and `docs/capabilities.md`; they do not redefine product requirements. Requirements become due when their capability is offered, rather than all before the first screen.

**Project authority:** current owner instructions and applicable platform rules take precedence. Within project documents, this plan owns product requirements and selected baselines; `AGENTS.md` owns execution rules; the state file owns the next task and decision index; `docs/acceptance.md` indexes observed evidence. Resolve contradictions explicitly in the owning document. Do not create a competing plan in a model's memory or a second backlog.

**External contracts:** source-specific statements are documentary observations to verify against the exact artifact/API at the relevant milestone. They are not certified integrations. Dated release/compatibility findings are identified in `docs/technical-baseline.md`; tooling findings are in `docs/capabilities.md`. Stable product meanings below remain acceptance requirements even when an endpoint or dependency changes.

## 2. Product outcomes and scope

**Default first audience:** one eligible user operating one supported self-hosted web installation and workspace. Keep multiple-account identity and ownership clear from the start; deliver multiple account management incrementally. Managed SaaS is a possible later distribution model, not an initial infrastructure requirement.

**First independently useful outcome: discovery and trader analysis.** A user can find relevant real traders, understand the ranking, inspect supporting performance/history/positions where available, compare selected traders under compatible definitions, save a selection, and carry it into a strategy. Public exploration must not require a trading key or completion of the engine proof. Use Polymarket's own product as the primary reference for concrete user tasks and available coverage; full feature parity is not an unlimited release requirement. [D1]

Support a beginner who knows no leader: an intended budget and simple policy/holding preference lead through supported filters to a small explained shortlist, an honest no-match, or insufficient evidence. Check known minimum-order, liquidity and policy feasibility before suggesting copying; suitability depends on the tested capital, delay, exits and account terms. Preserve the choice and budget into the draft/shadow route. Offer deliberate filter changes or same-budget simulation without silently weakening controls or making extra funding the only next step. Transparent rules suffice; no recommender model is required.

**Trading outcome:** extend that useful product through one complete supported journey:

1. Inspect a leader and understand the available evidence.
2. Build, understand and save a bounded strategy; observe its supported shadow behavior.
3. Connect one supported existing trading account through a demonstrated route.
4. Understand and, when needed, grant the relevant trading access.
5. Run an explicitly authorized bounded live proof; see actual orders, fills, costs, and unresolved state.
6. Stop new activity, understand remaining exposure, and recover or revoke access correctly.

Connection may occur earlier when useful; it is not a mandatory prerequisite for public-data exploration or simulation. A private installation can still require application sign-in. Persist private configurations behind appropriate access.

The **Strategy Builder** is a core product outcome: start with a compact form and one compatible copy template, supported editable controls and a clear management view (§8). A generic strategy-programming platform, every wallet type, complete historical backtesting, native apps, SaaS billing, and multi-venue operation are not prerequisites for this journey.

Measure three outcomes separately: user usefulness, engineering correctness, and follower economics after costs and risk. A profitable leader, submitted order, attractive interface, or passed test does not establish all three. Obtain real user feedback as soon as a small usable journey exists.

### Discovery coverage and interpretation

The intended discovery coverage includes **Predictions, Perps, and Combos**. Track support for viewing, analysis, simulation, and execution independently. A demonstrated public-data route must not be hidden merely because live execution is unsupported. Deliver a coherent increment early, then close declared coverage gaps; do not silently redefine completion as a small wallet table.

Keep instrument families separate from topic categories such as sports and crypto. Combos are multi-outcome positions, not a combined Predictions/Perps view. Preserve provider-specific mappings inside the adapter. [D1, D3]

Each displayed metric needs a concise contract: meaning, unit, period/time zone, included activity, source, computation/fetch time, and coverage. Starting source-contract examples that implementation must verify against the selected current API before presenting these metrics:

| Source | Material distinction |
| --- | --- |
| Predictions leaderboard | Finite-window PnL includes marked equity change net of flows; lifetime PnL is realized-only. Volume is shares, not dollars. [D2] |
| Combos on that API | A synthetic `combos` category; included in PnL rankings, without a corresponding volume board. [D2] |
| Perps leaderboard | Separate public contract: PnL subtracts trading fees and includes funding, excluding unrealized gains; volume is USD notional. Pagination is limited to the top 1,000, while address standing can extend beyond it. [D4] |
| Profile statistics and PnL series | Check meanings rather than field names: profile `trades` counts distinct markets, whereas `trade_count` reports canonical fills; active-wallet queries can aggregate a person's other wallets. PnL samples are cumulative, not amounts to sum. [D11, D12] |

Show official rank separately from local analytics or copy-suitability judgments. A leader's ranked performance may include activity that PolySia cannot copy. Identify the supported subset and uncertainty before suggesting that the ranking represents achievable follower results.

Label default sort/period and wallet-versus-person scope. Period changes need valid boundary evidence and return percentages need an explicit capital denominator; missing inputs remain unknown. A displayed probability or interval needs a defined target and method, not an unexplained confidence score.

### Data delivery contract

Use official APIs as the initial baseline; add a source only for a demonstrated benefit. Handle provider pagination, deduplication, available historical coverage and source ceilings. A UI page size is not a dataset limit, and the number of loaded positions is not an account total. Define completeness for the selected query; do not promise an exhaustive warehouse.

Name/profile search and direct wallet lookup must reach their supported provider scope, not merely filter downloaded rows. A local filter must say so. Predictions leaderboard continuation uses an opaque cursor tied to its query; wallet standing has a different response shape. Preserve source ranks, including ties and unranked results. [D2, D5]

Use selective caching, bounded historical retrieval and rate-aware refresh. Keep source/query provenance and continuation state. Long jobs expose progress and can resume or stop. On failure, retain useful last-valid data with its age and limitations; distinguish empty, partial, unavailable and zero. Switching sources must not silently change a metric's meaning. Prevent a late response from an earlier account/filter selection replacing the current view. Stale viewing evidence does not establish live readiness.

During operation and relevant upgrades, reuse a few representative adapter checks for consequential changes in fields, units, query scope or capabilities. Prefer ordinary responses; extra probes must be bounded, authorized and read-only. Distinguish outages/rate limits from demonstrated incompatibility, tolerate compatible additions and isolate affected capabilities. State check coverage: matching schemas do not prove unchanged economic meaning. A change signal cannot automatically switch sources, reinterpret history or upgrade a live component.

Acquire relevant public observations independently of per-follower decision processing. Reuse compatible data where access and billing allow, while keeping credentials and financial authority isolated. Use economical queries for broad discovery and appropriate freshness for selected active leaders. Persist checkpoints and detect/recover gaps; reconcile duplicates and corrections across sources. Streaming or polling is an implementation choice to prove, not a prescribed technology. Recovered history does not automatically become fresh trading work. If a chain adapter is selected, verify its actual subscription and reorganization behavior; connection-bound subscriptions alone do not provide durable delivery. [I1]

In the first relevant data task, identify the present or credible next decision needing historical evidence: which inputs can be retrieved later, which must be observed now, and the smallest justified sampling/retention scope under permitted access. Record uncollected or unavailable history. Reuse existing provenance/calculation contracts; no full-stream archive or feature store is implied. Sampling observational evidence must not weaken financial-record or recovery obligations.

Normalize the watched participant's economic action before strategy sizing: participant, native position/outcome, direction, incremental quantity, and reliable event/order identity. Reconcile overlapping aggregate and per-order representations while preserving both participants when both are watched. Do not blindly invert another participant's direction, turn transfers/splits/merges/redemptions into buys or sells, or fabricate an unavailable source-order identity. Verify supported protocol cases with representative fixtures; this does not mandate raw-chain ingestion. [P11]

## 3. Application identity and Account Connections

Keep application access, public-address observation, verified trading-wallet identity, trading permission, and current execution readiness distinct. Email, label, credential, signer, and trading wallet are different concepts. Google login to PolySia does not itself establish control of a Polymarket wallet. Private API authentication does not replace order-signing authority. [P1–P3]

Account Connections owns discovery, verification, authorization, connection health, recovery, renewal, and revocation. It does not choose leaders or calculate economic results. Keep it a cohesive module within the chosen application architecture.

The existing-account journey starts with the official unified SDK's public wallet capabilities. Before adding private account access, qualify the provider's actual consent scope, read coverage, expiry and revocation for the intended wallet. A venue session that permits order cancellation exceeds a read-only grant. Follow the [current route decision](docs/tasks/m3-account.md#existing-account-authorization) and retain NautilusTrader as the sole submission path.

The user must be able to:

- Watch a public address with an honest **View only** state, without a false ownership claim.
- Confirm the actual trading wallet and available capabilities, not only the connected signer.
- Retain the selected leader, draft configuration, and navigation context through connection and approval.
- Understand where approval appears, what it permits, when it expires, and how to revoke it.
- Reject a signature or leave an incomplete flow without losing the draft or causing hidden financial actions.
- See a specific next action when the wallet route is unsupported, disconnected, expired, or still being verified.

Automate credential handling only through a proven supported route. Do not require manual key copying as the default user experience, advertise an unproven one-click connection, or collect an owner's root private key to work around an unsupported embedded-wallet flow. A supported signing-library adapter does not prove cross-application access to an existing Google/Magic wallet. [P4]

Use stable internal identities and a canonical provider/network/trading-wallet identity, with ledger separation where relevant, within its ownership boundary. Reconnection or credential rotation must preserve one financial account, its history, reservations, and deliberate pauses. It must not duplicate money or silently resume a strategy.

After connection, automatically show a recognizable account summary: identity, observed/verified ownership, access, available cash/equity with clear definitions, relevant positions and freshness. Support naming, switching and managing accounts without separate manual fetches for every metric. Count underlying balances once; aggregate only compatible values and identify stale, missing or excluded accounts. Important account settings, labels, favorites and strategy drafts belong in durable workspace state, so an authorized user can resume on another device. Preserve filters, navigation and draft context through normal journeys.

Persist nonsecret operation identifiers and sufficient attempt state before retries. Reconcile an ambiguous authorization result before creating another grant. Bind approval to the intended account, signer, scope, and application session; reject stale or mismatched approval after a wallet/network switch.

Permission, connectivity, execution readiness, and reconciliation are separate facts. Refresh the evidence relevant to the intended action. Show revocation progress and remaining orders/positions separately; disabling a key does not make exposure disappear. Store dedicated signing secrets through an appropriate protected store; keep secrets out of Git, logs, chat, screenshots, and normal exports.

Do not delay a requested revocation until positions close. Explain remaining exposure and any lost visibility or control, and provide verified provider-management routes for funding, owner approvals or unsupported actions. Claim cancellation/closure only from confirmation. This handoff requires no PolySia custody or transfer subsystem. Check the visibility scope of each credential: an empty session-scoped order query does not prove that the whole wallet has no orders. [P10]

Provider capabilities, expiry, and scope must be obtained from the selected current contract and actual authorization result. Show the real grant. Do not represent an application budget as a provider-enforced maximum loss. Account-connection proof must use the intended existing-account route; testing another account does not silently satisfy an unsupported owner account.

## 4. Architecture: clear ownership with a small operational footprint

**Default:** a modular application, one supported deployment, and a supervised execution worker where runtime isolation is useful. A modular monolith need not place the UI, API, and trading loop in one process. Do not create microservices, an event-broker platform, or a database per module merely to demonstrate modularity. Nautilus itself has live-node process/lifecycle requirements that a selected integration must respect. [N7]

Define responsibility and allowed dependencies before implementing the first slice:

| Responsibility | Owns | Important boundary |
| --- | --- | --- |
| Application access and account connections | Application identity, verified account links, credential references, permission lifecycle | Login or hosting administration does not confer financial authority. |
| Observations and discovery | Provider evidence, leader activity, normalized/deduplicated observations, freshness and coverage | Observing an event does not authorize an order. |
| Strategy policy and allocation | Validated strategy revisions, selection/decision rules, account-level allocations and reservations | One effective spending authority, including concurrent strategies. |
| Execution integration | Translation of accepted intents, order requests, normalized execution evidence | Engine/provider objects do not spread through the UI and product domain. |
| Financial records and reconciliation | Durable financial facts, attribution, external activity, explicit discrepancies | An engine cache is not automatically complete wallet truth. |
| Product UI/API | User workflows and faithful presentation of the above | Do not independently recalculate a competing balance or permission state. |

These are responsibilities, not six prescribed services. Modules can share infrastructure and explicit transactions. Judge boundaries by ownership, cyclic dependencies, uncontrolled cross-module writes and unnecessary change propagation.

Use stable IDs, clear workspace ownership, typed units, a canonical schema, provider boundaries and externalized configuration. Preserve a documented installation, backup, restore, and upgrade path. Avoid speculative abstractions for unknown future products.

**Selected database baseline: PostgreSQL 18, using its current suitable maintenance release.** The expected server-backed product has durable user state, concurrent background/data work and financial transactions; one relational operational database is a practical starting choice. This accepts the overhead of operating a database service. Evaluate database fit against the actual workload and documented concurrency/operating constraints. [DB1, DB2] Provision one supported configuration with tested initialization and product restoration; avoid a second database, warehouse or cluster without a concrete need. A major database change requires a demonstrated need and a recorded decision; a newer major release alone does not reopen this baseline. Check the actual driver, canonical schema, product backup/restore tools and chosen deployment image against PostgreSQL 18.

### Authority for important facts

- Repository history is the authoritative project record of intent, code, design decisions, configuration definitions, reproducible commands, and evidence references. Operational financial records live in durable application storage; secrets live in protected secret storage. Keep small redacted evidence in Git and reference large retained artifacts by immutable identity/hash and retention location. A clean checkout must explain how to restore the complete supported system; it need not contain private databases or credentials.
- Provider evidence establishes external orders, fills, and wallet changes; preserve provenance and uncertainty when sources disagree.
- One product-level authority governs allocation and reservation under current permissions. Engine checks can be additional controls, not an independent spendable-balance policy.
- A stable mapping connects leader observation, strategy revision/run, copy intent, engine order, venue order, and resulting fills. Financial intent identity includes run scope; shared observation deduplication must not suppress a different run's legitimate decision.
- Replayed events update financial records idempotently. Outside wallet activity and existing commitments remain part of reconciliation.

### Workload and resource control

Define the supported workload and bound concurrency, queues and provider consumption. Protect control/reconciliation and active observation/execution from discretionary analysis, backfills and diagnostics; avoid starving active accounts. Reuse spare capacity without promising unlimited-load performance. Process separation alone does not isolate shared CPU, database connections or provider quotas. Keep financial coordination scoped and avoid holding account locks during unrelated network waits.

Make queue delay, deferral, skipped observations and expired work visible; distinguish a missed check from a demonstrated missed trade. Polymarket documents delayed/queued IP throttling as well as separate signer limits, so error counts alone do not reveal saturation. [D8] Before submission, recheck current pause/permission/configuration, freshness and capital constraints within the account's submission authority. A newer entry pause invalidates unsent new-entry work; preserve reconciliation and separately authorized cancellation/risk-reduction operations. Broader emergency stops follow their explicitly defined semantics. Already submitted or uncertain requests remain visible and require reconciliation.

Keep LLM inference outside the mandatory per-order path. Optional explanation or research uses the same deterministic authority and financial controls. Leave measured operating headroom; expose configured/tested capacity and its limiting resource rather than a universal wallet-count promise. Bound and back off retries by failure class; an unknown financial response is not a fresh action to retry.

### Component lifecycle and replaceability

Keep a small interface around demonstrated needs: submit an approved intent, query/cancel supported orders, report capabilities, and receive attributable results. Keep product account identity and financial acceptance requirements independent of the selected engine.

Contain component-specific imports, startup, configuration and state translation within its boundary. Independent discovery/account-viewing functions must start and work when an optional engine is absent; dependent capabilities report their actual availability.

Before detaching an execution integration, stop new work and reconcile or explicitly transfer responsibility for pending orders, uncertain submissions and remaining exposure. Removal does not imply closing positions. Remove unused workers, subscriptions, imports, configuration and dependencies while preserving shared resources, readable financial history, provenance and necessary recovery state. Reinstallation must preserve identity and deliberate pauses, without silently restarting trading.

Changing engines should mainly affect the integration and its evidence; state migration and revalidation may still be necessary. Prove an absent → enabled → disabled/removed → reconnected lifecycle. Do not promise an instantaneous swap, erase necessary history, or build a universal plugin platform or second production engine merely to prove flexibility.

Apply the same necessity check to any retired workflow: remove its exclusive code, tests, configuration, docs, jobs and dependencies after checking consumers and retention needs. Give temporary flags/compatibility work a removal trigger in the existing task. A plan topic does not itself justify a new file, service or checklist.

## 5. NautilusTrader V2: selected foundation and qualification

**Selected development baseline:** the newest suitable **released NautilusTrader 2.x artifact**, including the current V2 release candidate when no final V2 release exists. Prefer upstream execution, risk and simulation infrastructure over recreating it. A prerelease label alone is not evidence that a custom runtime would be safer, cheaper or faster.

Resolve the exact version at M0 from official release/package records, record the release channel, publication time, artifact source/hash, Python/platform compatibility and corresponding API documentation, then lock it. The dated snapshot in `docs/technical-baseline.md` informs this resolution. The 2 December 2026 documentary check found `2.0.0rc10` as the newest released V2 RC. A moving development branch or nightly wheel is a separate choice and is not synonymous with the latest release. [N1, N9]

Current V2 documentation warns that plain installation can resolve to V1. Verify the installed `2.` version and actual imported API; installation success alone does not satisfy this baseline. Standard CPython 3.14 is within the documented V2 support range, but the complete dependency set and actual host still require testing. Do not replace system Python. [N9, PY1]

Use the newest compatible official release of Polymarket's unified Python SDK (polymarket-client, upstream Polymarket/py-sdk) alongside NautilusTrader V2. Exercise an actual supported SDK workflow. Use it for public discovery, account authorization or a demonstrated adapter gap. Nautilus owns order submission. Keep **one authoritative route for each order** and a narrow integration boundary. An SDK is not a second production runner or a shortcut around reservations, identity, reconciliation or pauses.

### Reuse boundary

| Responsibility | Direction |
| --- | --- |
| Generic event-driven execution, supported order lifecycle, simulation and engine risk primitives | Reuse the selected Nautilus release when its capability fits; avoid duplicating a subsystem merely because integration takes work. |
| Leader discovery and interpretation of public activity | PolySia product/data adapter responsibility. |
| Copy policy, follower constraints and shared-account allocation | PolySia-owned deterministic rules and one spending authority. |
| Existing-wallet connection and scoped authorization | Prove the intended Account Connections route independently of an engine example. |
| Durable intent/reservation, attribution and wallet-wide reconciliation | Product obligations; combine engine/provider evidence without treating an engine cache as complete financial truth. |
| User flows, usability, operations and recovery | Product outcomes to demonstrate in the installed system. |

**Avoid both duplicated machinery and blind delegation.** Map each needed behavior to an upstream API, narrow adapter or genuine product gap before implementing it. A plan for a custom generic scheduler, order manager, fill simulator or second engine requires an evidenced missing capability and comparison with a bounded upstream integration or contribution.

### Documentary constraints to verify in the pinned artifact

- The current Polymarket adapter documents market-protocol and wallet-specific capabilities; Nautilus V2, Polymarket Data API V2, trading-service version and market/order protocol are different version axes. Keep a compatibility matrix for the actual route. [N3]
- Session-scoped results do not establish wallet-wide orders/positions, and estimated commissions do not establish actual fees. Unsupported Combos or other execution capabilities do not remove the corresponding public-discovery obligations. [N3]
- Current cache documentation offers PostgreSQL and Redis backends. Evaluate the selected artifact before adding another service. Its best-effort persistence does not establish atomic durable financial intent or a complete event archive. [N4]
- Engine simulation must model the selected policy's delay, finite liquidity, partial/nonfills and costs. Engine connectivity/dry-run examples are not simulated-fill evidence; changing their flags can create real actions. [N5, N6]

### Development and funded-use gates

M0 admits a reproducibly installed V2 artifact to bounded development and simulation after the relevant small proofs. M2/M3 establish the actual copy/account/recovery contracts. **Funded use is a separate decision**: recheck upstream release qualification, unresolved defects, actual permission and project evidence at M4. Maintainers currently advise against RC/development wheels for production with real capital. Local tests do not erase that qualification. [N9]

The default while that restriction remains is to continue useful discovery, replay and Shadow work. A requested bounded funded experiment on a prerelease would require a separately recorded owner decision, explicit limits, independent review and a permitted executor; it is not ordinary production readiness and is not authorized by this plan. Do not construct another engine merely to avoid this decision.

Reconsider the baseline when evidence identifies a mandatory gap or a materially better route. Assess proportionate remedies such as configuration, supported API composition, a narrow adapter, an upstream fix or a bounded wait. Compare their total cost with the actual replacement, including its unverified behavior, validation and maintenance. After bounded investigation and independent review, the coordinator may change a technical baseline within authorized development scope, recording evidence, costs, lost/recovered capabilities and migration consequences in the owning contracts. Owner action is needed only when the change crosses an actual scope, financial, external-cost or irreversible-action boundary. Do not silently downgrade to V1, change the runtime branch or begin a substantial permanent fork. A blocked engine capability does not prevent independent product progress.

## 6. Bounded integration proof and system validation

Before broad dependent implementation, record the exact artifact/revision, actual host, decision-changing questions, concrete effort/cost allowance and stop conditions in the current repository task. Prove the selected V2/CPython 3.14/PostgreSQL 18 baseline using the smallest representative integration. Isolate unsupported capabilities and reconsider a settled decision only for material new evidence. Reuse fixtures; do not build two substantial runtimes as a comparison exercise.

The table below defines evidence needed for the **selected implementation** before the corresponding capability or release claim. Only the decision-changing subset belongs in M0; perform the remaining system-wide financial and recovery validation as the selected path gains those capabilities. This ordering preserves every relevant acceptance requirement.

| Proof | Evidence needed |
| --- | --- |
| Install and identify | Reproducible installation on the supported host, including native dependencies and deployment format; matching docs, protocol, wallet and session signing; no silent owner-key fallback. |
| Complete one copy | Attributed leader event → bounded durable intent → supported order/fill evidence → understandable result. Simulation and actual venue results are labeled separately. |
| Fail and recover | Duplicate observations, ambiguous submission, partial/late fills, process interruption, and storage failure preserve commitments and do not duplicate financial actions. |
| Reconcile authority and money | Expiry/revocation/rotation, outside wallet activity, actual fees and remaining orders reconcile without fabricated balances or blanket success. |
| Account for reuse cost | Record demonstrated work saved and added by the selected integration, including adapters, forks, operating processes, debugging, upgrades and resources. Do not invent a counterfactual time-saving percentage. |

Critical authority and accounting behavior are acceptance gates. Usability, integration effort, resource cost, latency and optional capability coverage can be evaluated comparatively or partially. State unmeasured values rather than invent numbers.

For performance claims, measure the observable path from leader activity through source availability, detection, decision, submission and venue result. Preserve timestamp precision/provenance, normalize storage time consistently, and account for clock skew and unknown intervals. Count eligible opportunities, exclusions, submissions and fills under comparable conditions. An isolated CPU benchmark or more detected events does not establish faster useful copying, better economics, or the value of saved development work.

Before changing a component, budget or policy to address poor results, locate the first failing prerequisite using attributable observations. Aggregate skip counts, successful API calls or zero fills alone do not identify a bottleneck. If a venue delay matters, use price and executable-depth evidence at the relevant post-delay time; an earlier quote cannot establish later executability. Instrument only the unresolved causal question and preserve the applicable financial controls.

Source comparisons must state the window, sample size, reference population and known gaps. Separate request latency, observation delay, freshness, availability and event coverage. Percentiles of received events do not include missed events; observation-time coverage is not event coverage. If completeness is unknown, label reference-set coverage or uncertainty. Sources sharing underlying evidence are not independent confirmations. Collect useful measurements from ordinary authorized work; dashboard refresh reads stored results. Bound active probes and keep inactive paid sources inactive. Start with an explicit source policy and compatible fallback; automatic routing needs demonstrated benefit.

Use controlled fixtures and replay first. Obtain real provider evidence for claims that depend on a working connection. An explicitly authorized bounded live test through the permitted executor is separate. If the technical proof is blocked, continue independent discovery, UI, account viewing, and shadow work.

Keep a small reusable set of representative inputs, observed availability/arrival times and ordering, market/fee metadata and known gaps for equivalent replay; identify unknown time intervals. Replaying recorded decisions alone cannot test a new policy. Insufficient observation quality limits conclusions about leader quality and follower economics; it does not block independent discovery delivery.

The execution interface must preserve durable intent/reservation and a stable submission identity before sending, an explicit uncertain-result state, and reconciliation before retry after an ambiguous response. Convert or release reservations only as reconciled fills and conclusive order evidence justify. A timeout, an inconclusive/absent query result or cancellation-request acceptance alone does not establish that the commitment ended. Recover unresolved obligations after restart before admitting new exposure; do not present uncertain capital as reusable. Do not assume a scheduler, database name, cache option, or retry library establishes these properties. A storage failure that undermines a new commitment must prevent that new exposure; preserve possible reconciliation and authorized risk-reduction paths.

Validate the final normalized/signable request against the approved intent, reservation, price and amount limits, and cost assumptions. Inspect consequential rounding, missing-value, fee and retry defaults in the pinned adapter/SDK. Normalization must not silently change authorized economics or turn missing required cost evidence into zero; internal retries must preserve the same ambiguity and submission-identity contract. Bind tests to the actual outgoing representation without issuing an unauthorized order.

Track intent, unfilled order remainder, matched fills and settlement separately. Canceling a remainder does not erase fills; matched is not automatically settled. Preserve identity through correction/retry and reconcile mixed or failed settlement under the selected contract. [P12]

## 7. Reuse policy for the rest of the product

For a material integration decision, check current official releases, migration notes, removed APIs and production restrictions against the installed artifacts. Exercise the smallest real workflow that can distinguish the alternatives. Record the chosen pin, actual result and condition for revisiting the decision. Deprecated interfaces require an evidenced need and independent review.

Before building a new capability, independently look for existing project code, upstream products, modules, components and skills that solve the user's actual problem. Include suitable published experimental releases. For a consequential choice, record the candidate used, the smallest adaptation, any remaining gap and the representative evidence. A reviewer checks the actual implementation against these claims before expansion. Choose them when they reduce total delivery and maintenance effort. Check consequential gaps, released behavior, installation/upgrade burden, licensing/attribution and recovery in a short task decision; do not launch separate audit projects. Custom work should fill demonstrated gaps or provide PolySia-specific value.

Treat labels such as experimental, stable, mature, modern or professional as prompts for a specific intended-use question. A label alone establishes neither fitness nor failure. Use exact-version evidence and, when uncertainty can change the decision, the smallest permitted representative experiment. An authoritative mandatory incompatibility can already settle a question. Compare adoption and rejection using comparable evidence, including the actual alternative's untested behavior and the costs of integration, validation, operation, maintenance and AI execution. A successful narrow experiment establishes only its observed scope; respect concrete upstream restrictions and mode-specific release gates.

Apply the same rule to strategy methods. Probability models, capital optimizers, visual editors and natural-language authoring remain optional candidates. Start with understandable rules and a simple comparison baseline; adopt a method only when its required data and measured benefit justify the integration. A mathematical formula or library is not a validated estimate of trading advantage. Keep policy components replaceable without requiring a generic programming language or optimizer platform.

| Area | Practical starting approach | What remains ours |
| --- | --- | --- |
| Provider connectivity | Current official SDK/API behind a narrow adapter, or the selected engine adapter | Wallet/permission policy, interpretation of observations, financial correctness. |
| API, validation and migrations | Existing well-supported frameworks when they fit the selected language | Domain contracts, transaction boundaries, schema and recovery decisions. |
| Authentication | Established login/session mechanisms appropriate to the deployment | Workspace/account ownership and financial authorization. |
| UI | One component foundation, shared design tokens, and only needed components | Product flows, clear financial states, identity and visual quality. |
| Scheduling | Existing timer/scheduler for periodic maintenance where useful | Durable trade intents, idempotency, orchestration ownership and recovery. |
| Observability | Structured events, useful logs and health signals first | Trace from observation to financial result; actionable errors without secrets. |

NautilusTrader 2.x, standard CPython 3.14 and PostgreSQL 18 are selected starting branches. React and strict TypeScript are the selected frontend foundation. FastAPI and SQLAlchemy/Alembic remain conditional backend options. At initial selection or a justified upgrade, prefer the newest suitable released dependencies and supported maintenance versions within agreed branches. Record a material reason for an older version. Do not chase newer Python/PostgreSQL major branches or floating `latest` tags automatically. Pin runtime, direct/transitive dependencies and deployment images with reproducible lockfiles/artifact identities. Confirm native wheels and database-driver/migration compatibility. Use application-managed environments, without modifying system Python or forcing unrelated upgrades.

Use existing tooling for low-maintenance update proposals and affected checks where useful. A newer release is a proposal, not a moving milestone target or automatic live upgrade. Preserve upstream production restrictions (§5); dated version examples do not select the implementation. Separate engine changes from unrelated upgrades when useful for diagnosis.

The official SDK is a required dependency. Verify its exact release and behavior on Helsinki. Use documented direct reads only for demonstrated gaps behind the same integration boundary. New integrations with Polymarket's Predictions Data API should target its current V2 contract; Perps and optional providers retain their own verified contracts. Data response version, market trading protocol and SDK package version are separate compatibility decisions; a single “V2 supported” flag is insufficient. Pin selected artifacts and verify required methods rather than adopting every latest prerelease. [D6, D7]

The owner selected React and React DOM, strict TypeScript, Node.js LTS, Vite with Rolldown, Tailwind CSS, shadcn/ui with Base UI, Lucide React, TanStack Query, TanStack Table, Recharts and React Router as the long-term frontend. Adopt each library as its workflow needs it. Migrate by complete user journey. When a replacement and recovery route are independently qualified, retire its superseded implementation, switches, scripts, fixtures and active instructions in the same delivery. Recover from the previous immutable release or supported operator procedure. Build assets ahead of time and serve them through the existing Python host. Existing verified journeys and financial gates remain in force. [U1]

PolySia is an open-source platform for trader discovery, strategies, execution, analytics, quantitative research, simulation and replayable backtests. Humans and authorized software consumers share headless, testable capabilities in a modular monolith. Core trading and research must work during an AI outage. Preserve dataset and strategy/configuration versions, event and observation clocks, units, gaps and trial evidence. Use the existing Nautilus engine and reproducible contracts across all interfaces. [Architecture decisions and adoption boundaries](docs/architecture.md)

Add table and chart capabilities only when the rendered journey needs them. A leaderboard may justify a capable table; a financial time series may justify a specialized chart. Do not install multiple chart systems or require Storybook before the first usable screen. Reused components still need correct content, interaction, accessibility and maintenance.

Use suitable existing page patterns with shared typography, spacing, icons and semantic tokens/status components through real Leaderboard, Accounts and provider-settings reference screens. Judge a calm, attractive, coherent rendered result: hierarchy, alignment, readable density and responsive composition. Include loading, partial/stale, unavailable and recovery states; color alone must not convey status. Later sessions extend the accepted conventions. Functional success or library installation alone does not establish visual quality; assess actual interaction and comprehension.

Establish a distinctive, coherent PolySia identity and a compact **brand board** before broad screen implementation: wordmark/mark direction, typography, semantic palette, spacing/density, icon conventions and representative financial UI composition. Resolve a usable first direction in a bounded design task; the owner can refine reversible preferences after seeing it. A generic component-library demo does not meet the visual-quality target. Keep canonical editable logo/mark source assets, required runtime exports and source/license notes for adopted assets in the repository. Produce only useful variants, such as compact or monochrome. Reuse identity through stable shared components and semantic tokens; keep brand accents distinct from financial status meanings. Routine asset, font or palette changes should flow through these shared definitions instead of page-by-page rewrites.

### Brand and rendered-experience acceptance

The brand board is a reviewable design reference, not proof that the product renders well. Store its editable token/asset definitions, preview and source/license notes in the repository. Carry the initial direction into one working representative screen and obtain independent visual critique before expanding its conventions; resolve material mismatches through shared components/tokens. Review actual **Leaderboard/Trader**, **Strategy Builder**, and **Accounts** examples as they become available. Evaluate visual hierarchy, typography, alignment, density, consistent assets, useful information and the next action. Use real representative values, long names and missing/partial data; polished placeholders cannot satisfy a data workflow.

At the first UI milestone, inspect a desktop viewport and a narrow mobile viewport, keyboard/focus behavior, relevant zoom/reflow, and loading/empty/stale/partial/error/recovery states. For every offered appearance mode, check text, charts, focus and financial states. Record screenshots with viewport and revision plus interaction evidence. Clipped critical values, unreachable actions, misleading financial state or unreadable contrast are acceptance defects. Subjective polish is reviewed against the agreed reference with a stated rationale; no invented numeric beauty score is required.

Use a brief owner task observation when available: find a trader, explain a metric's scope, preserve a selection and explain the draft's budget/mode. Record success, confusion and remaining issues. Automated interaction and an agent's opinion are not human testing; pending feedback remains visible without stalling unrelated engineering.

Initial product content and maintained documentation use plain English; preserve external/user text and keep strings, time zones and numeric/currency formatting separable for later localization. Support desktop and narrow mobile browsers. Use WCAG 2.2 AA as the critical-flow accessibility target: check keyboard operation, focus, labels/errors, contrast, non-color status and reduced-motion behavior in the rendered journey. Record gaps; do not claim conformance from a component library or this plan. [U3]

Use short contextual explanations and labelled actions across product, setup and help so newcomers can understand state, consequences and the next step. Preserve precise financial meanings. Seek relevant newcomer/limited-English feedback within ordinary usability work; this neither requires translation nor permits claims of human comprehension without evidence.

Give shared metrics, limits, capabilities and formatting one responsible contract/helper. Keep a short domain vocabulary and stack conventions in or linked from `AGENTS.md`, reusing the existing contracts: user/account/signer, strategy/run and intent/order/fill remain distinct across code, APIs, schemas, configuration, diagnostics and docs. Allow language-appropriate casing and mapped friendly UI labels. Use existing format/lint/type tools for mechanical rules; consequential renames identify affected consumers. Server validation stays authoritative; no separate convention manual is needed.

Supported everyday settings should change without editing source or releasing software: validate, persist and apply them consistently, retain/reset safe defaults, and reject invalid changes without losing valid operation. Separate presentation preferences, deployment/secrets and trading/risk settings. Define each supported setting's type, unit/basis, scope, authority and effective timing. Show effective values and relevant overrides; preserve explicit user values when defaults change. Presentation changes must not restart or reset trading. Implement a small useful settings set, not an arbitrary theme/configuration builder.

A persistent personal system/light/dark preference is a small default if the selected foundation makes it economical. Check every offered mode, including charts, focus and status. Otherwise deliver one coherent accessible theme first. Shared tokens provide preparation; owner-wide theme publishing stays conditional (§12 E4).

Applicable financial limits intersect; a narrower scope cannot weaken a broader ceiling. Percentage/loss controls define the monetary base, included costs/marks, cash-flow treatment, period/reset rule and triggered action. Preview allocation-change consequences. Publish complete validated revisions atomically, reject stale concurrent edits and distinguish saved from worker-applied settings. Every write path uses the same server validation. Current controls govern unsent work; submitted/uncertain commitments stay reconciled. Rollback creates a new valid prospective revision without erasing fills, consumed allowances, pauses/exclusions or revoked authority. If feature flags are introduced, use typed safe defaults/error behavior and record decision-relevant variants; flags cannot grant trading authority or bypass acceptance.

APScheduler is a scheduling candidate, not an order ledger. The stable FAQ warns against sharing its job store across scheduler processes because jobs can duplicate or be missed. Version-specific behavior must be checked before combining API workers and background jobs. [U2]

The architecture should give exactly one active executor authority for each account's applicable commitments, or prove equivalent coordination. Multiple web workers must not accidentally create multiple trade runners. Handover must actually prevent a former owner/stale process from submitting; restored or developer clones start nontrading until current ownership and state are verified. Test that boundary using the selected coordination mechanism, without requiring a new coordination platform. An application login provider does not change this boundary.

If the selected integration uses order heartbeats, coordinate their lifecycle at the API-key scope. The current contract arms key-wide timeout cancellation on the first accepted heartbeat, has no disarm call and provides best-effort cancellation. It is not a harmless diagnostic. Transfer responsibility or verify intended cancellations during shutdown, and reconcile before resuming; closing a client does not remove that obligation. [P10]

### Optional data providers: value, connection and consumption

Keep **Trading Accounts** and **Data Providers** distinct. Reuse familiar connection/status controls without conflating financial authority with data access or building a generic integration platform.

Goldsky is an optional candidate. Its Feeds API supports bounded Polymarket queries without deploying a pipeline; Turbo serves continuous replication into a destination. Choose the simplest route that fills a measured gap. Compare the same wallets, periods, identifiers and required fields against the baseline for coverage, freshness, effort and consumption before claiming better data or economics. Verify the chosen dataset/schema and protocol coverage; brand-wide support does not establish complete history. [G1]

The user should understand incremental benefits, connect, verify, configure a usage scope, enable it, monitor it, and stop it. These are lifecycle responsibilities, not seven required screens:

- Saving a key without a capability test means **Saved · Not verified**. A successful bounded test records what was checked and when; it can remain **Connected · Data use disabled**.
- A Feeds key differs from a management token. Request only the needed credential, store it server-side, and keep it out of URLs/logs. Verification must not create/rotate shared keys, deploy resources, or enable payment fallback. [G2]
- A successful Polymarket data test can consume credits because API-key usage is metered by returned rows. Bound and disclose that test; do not promise free verification. Starter credit is one-time, not monthly. Recheck actual account terms at activation. [G3]
- Enable ongoing work only for an authorized feature, scope and consumption budget. Show verified capabilities separately from active use, account credit and permissions. Reuse existing authorization within those bounds.
- Display provider-reported credit/cost only through a verified supported interface. Otherwise show **Unavailable**, a billing-dashboard link and separately labelled local usage estimates. Feeds-key access to a remaining-credit API is unverified; this optional display is not an activation prerequisite.
- Distinguish application consumption limits from provider billing controls and delayed metering; do not promise an exact invoice ceiling from a local estimate. Goldsky documents provider spending caps for Scale/Enterprise. [G4]
- Disable new local requests/jobs and expose any remaining remote resources or charges. Removing a key does not cancel a remotely running pipeline. If PolySia manages such resources, stop/reconcile them within its authority and verify the outcome; otherwise guide the owner. Preserve independent baseline features during failure or disconnection.

## 8. Strategy Builder, simulation, and Live

### Build, understand, and manage

Provide a simple preset/form journey covering who and which markets to follow, entry conditions, position sizing/budget, position management and exits, and risk limits. Reuse leaderboard, saved selections and supported address lookup without re-entry. Reveal advanced controls progressively. Recommendations require understandable supporting evidence; a label such as “smart” does not establish that capability.

Use one validated, versioned strategy definition for presets, editing, readable preview and execution. Every enabled control must affect behavior as described. Validate required observations, instrument semantics and supported actions before activation; explain incompatible combinations instead of ignoring fields or substituting a policy. Start with one coherent copy template and a small useful control set; track intended but unsupported options explicitly. Trade-by-trade, proportional and target-position copying are alternatives, not three required engines.

Save/reload drafts and duplicate a configuration into an independent draft. Record the effective revision for each run. Editing a strategy or its source watchlist must not silently retarget active work or change management of existing positions. Explain the application boundary of an accepted revision. A preview describes the rules, account, budget and mode; it is not a performance forecast or trading authorization.

Provide a compact overview of name, run/mode/account, status, budget/commitments, open exposure and attributable results with their valuation/cost basis. Let the user inspect recent actions and reasons for skips, change a draft, duplicate, or use distinct trading controls. Show configured/tested leader and run capacity before activation; no automatic capacity optimizer is required. Successful activation can mean waiting for the first eligible opportunity. Measure setup usability without promising an immediate trade or a fixed onboarding duration.

For a returning user, summarize a selected interval: follower result separately from deposits/withdrawals, costs, commitments/open exposure, copied/skipped reasons, changes and next action, with freshness and unresolved state. Derive actionable in-product notices from the same activity records, with account/run, severity, time and duplicate control. A healthy waiting run is not an incident. Notification delivery must not determine whether financial controls operate; an external channel is conditional (§12).

During ordinary leader/run review, show available evidence of material changes to recorded selection/policy assumptions and an explained review action. Distinguish missing evidence, healthy inactivity and demonstrated change; recent losses alone do not establish deterioration. Reuse existing observations/notices without a new score or watcher. A suggestion cannot retarget a run or enlarge authority; deterministic readiness/risk controls still apply. Automatic reselection remains conditional (§12 E5).

### Policy meanings that must stay explicit

- **Markets and timing:** use verified provider identifiers and topic/tag mappings. Base timing filters on observable timestamps/state; do not invent universal event stages. Missing timing evidence stays unknown. Scheduled end, actual resolution and redeemable capital are distinct. [D9, P9]
- **Sizing and affordability:** fixed size and an explicit minimum-valid-order mode are practical initial candidates. Resolve the current instrument/order constraints, units, precision and applicable fees before committing. Trading minima and incentive-qualification minima are different. If the valid order exceeds available approved capital, skip with a reason; never silently increase a different sizing choice or its budget. [P7, P8]
- **Economic sizing unit:** define whether sizing is per reliable source order or incremental executed amount. Track cumulative source execution and follower commitment; apply minima, rounding and caps cumulatively. Equivalent split fills, batches or overlapping representations must not multiply the target or reservations. If required source identity is unavailable, explain the unsupported mode or use a separately declared supported policy.
- **Price and liquidity:** distinguish adverse deviation from the leader's price from execution slippage against the follower's own reference; identify units and reference time. Zero tolerance can legitimately produce no fill. Assess liquidity for the proposed size using fresh executable evidence, spread and expected impact; a popular market name or volume figure is insufficient. An unchanged price alone does not establish stale data.
- **Repeated entries and exits:** define repeat purchases, partial leader exits, reversals, exit-condition composition, priority, quantities and threshold/cost basis for the supported policy. Concurrent triggers must produce coordinated actions against remaining attributable exposure. A trigger requests an exit; it cannot guarantee execution at its threshold. Identify whether a condition is monitored by PolySia or provided by the venue, including the corresponding runtime/data dependency. Verify actual order capabilities. [P7]
- **Proportional reductions:** require reliable pre-sale leader inventory or a declared copied-lot denominator. Unknown prior holdings cannot imply a full exit; use an explicit bounded fallback or skip and explain. Never sell unrelated holdings to satisfy that inference.
- **Risk and resolution:** presets map to inspectable numeric settings and retain account-level controls; labels do not establish guaranteed loss ceilings. Explicitly accepting the whole funded stake at risk without an active stop can be a supported unleveraged prediction-position policy. It is not a general Perps risk model. Holding through resolution must be a chosen policy, with redemption/owner responsibilities defined, rather than an unnoticed fallback for missing exit logic. [P9, D10]

When multiple leaders are offered, assess shared event/outcome exposure and concentration before activation; multiple highly ranked leaders do not establish diversification. Unsupported or uncertain exposure remains visible.

Keep instrument family, decision rules, capital/risk limits and order-execution technique distinct. A time-slicing method changes how an accepted intent executes; it does not grant extra budget or establish profitability. Add a technique or multi-leg strategy only for a demonstrated need with every required leg, permission and lifecycle supported.

### Independent runs and financial truth

Share strategy rules across modes only where they retain the same meaning. Each run has a fixed mode and attributable state. A user can start a supported Shadow or authorized Live run from the same reviewed draft. Alternative Shadow experiments may reuse observations while retaining separate hypothetical capital and results; do not sum them as one achievable portfolio. Strategies simulated together in one account share modeled cash, commitments and finite liquidity, just as their joint claim requires. A live run created from a shadow setup starts with reviewed configuration, current account evidence and permission; it inherits no simulated money, positions, queued actions or performance claims.

Concurrent strategies on one account share actual wallet funds and positions. Attribute commitments, fills, inventory, costs and results to runs while reconciling aggregate venue truth and outside activity. Coordinate spending and exits so one run cannot unintentionally sell another's allocation. If overlapping account/instrument runs are initially unsupported, reject that combination visibly and track the gap. A strategy budget is an application control, not a separately custodied wallet.

Prove one complete supported entry, reduction/exit, applicable settlement and return-of-capital cycle. Do not catch up historical leader actions automatically on start/resume. Before submission, apply later reliable leader activity already observed for the affected allocation/outcome; suppress an unsent entry superseded under the supported policy. A leader exit during a pending follower entry must not make cancellation obligations or late fills disappear. Preserve the configured policy when reconciling those outcomes.

Keep cash flows, reservations, fills, fees, open exposure, marks and estimates distinguishable, using exact arithmetic and explicit units. Unknown values do not become zero. Marked value, settled cash and immediately spendable funds are different. Follow source inclusion rules: do not charge fees or add funding twice to an already-net figure. Separate conditional/estimated rewards from realized trading results and specify the return's capital basis; a temporary incentive is not evidence of durable expected return. [D4]

Keep an auditable financial journal with explicit corrections or equivalent traceability. Record actual assets/base units and separately timestamp any reporting conversion. Actual-fill results already reflect paid prices; do not deduct embedded spread/slippage twice. Model the follower's verified or explicitly assumed fees/incentive eligibility, not the leader's tier. Preserve zero, delayed/disputed and supported exceptional settlement outcomes without inventing a closing sale.

Deeper Perps support remains conditional. For any offered analysis, simulation or execution claim, handle the relevant notional/margin distinction, mark-based valuation, resolved margin mode, funding, liquidation and instrument lifecycle. Use current instrument constraints and actual account settings; do not reuse prediction-position accounting or fixed leverage examples as proof. Public Perps viewing remains independently deliverable. [D10]

A meaningful shadow evaluation includes observation delay, prices available to the follower, liquidity, partial/nonfills, costs and data gaps. Avoid look-ahead; record the hypothesis, eligible population, baseline/window, versions and stop conditions before comparative claims. For a claim that selection adds value, retain a simple selection control and no-copy cash reference with comparable capital, risk, policy, account terms and periods, including idle funds and skipped/failed work. Do not select favorable control seeds after seeing results.

Preserve attempted variants and inspected windows across sessions and renaming. A window used to improve a method becomes development evidence. Fragmented fills and correlated events are not independent skill samples; use time/group-aware validation for such claims. Selecting the best tried variant remains exploratory until evaluated independently. A small live proof does not establish performance at other capital/delay levels; evaluate a small declared range before widening those claims. Advanced statistics, backtest UI or optimization are not prerequisites for an honest initial comparison.

Record effective policy/configuration and calculation versions independently of the product release. Preserve historical decisions, inputs/assumptions and actual financial facts when rules change. New-policy experiments produce separate results; upgrades must not reinterpret history through today's rules.

Pause new entries, cancel orders, close positions, disconnect, revoke, logout, and uninstall are different actions. Show what remains active or exposed. A normal UI logout must not silently alter an explicitly running strategy; a restored backup or replaced credential must not silently restart one.

An entry pause also blocks increases to existing positions. Persist owner pauses, manual-close/reopening choices and exclusions separately from worker health. An unexplained external reduction blocks further increases for the affected allocation until reconciled, rather than triggering automatic replenishment. A deposit does not enlarge fixed strategy authority or resume trading. Allocation increases apply to future eligible work by default; reductions release only verified uncommitted funds unless separately authorized cancellation/sale is requested.

## 9. Development scope, permissions, and deployment

Do not build an independent KYC or identity-document collection system for initial development. Defer broader public-offering/SaaS legal and commercial work to that decision, while respecting the provider conditions applicable to current actions.

Retain the execution server's official geographic check. A requesting-IP result does not establish a user's complete eligibility. Honor applicable restrictions for live work; server placement is not an eligibility workaround. Shadow simulation does not need trading authority, but its data access must remain permitted. [P5]

Keep actual trading authority, account, budget, permitted operations and stop/expiry conditions explicit. Use authorized executors; this planning file grants no signing or transaction permission. Within established authority and cost bounds, continue reversible implementation and verification without repeated permission requests. Escalate when new information materially changes financial authority, external cost, irreversible effects or scope. Consider the cost of delay and repeated investigation as well as action; isolate an unresolved dependency instead of blocking independent work.

Before live exposure, resolve required numeric limits for the supported route: order/account exposure, acceptable price/age, data/reconciliation freshness, queue expiry and stop/reactivation. Missing or invalid values do not mean unlimited. A dedicated test allowance defines exposure, turnover and loss/cost meanings and remains durably shared across sessions, branches and runners; restart never resets or replenishes it. Application authority cannot override the coding platform's actual permissions. A prohibited action requires an authorized handoff, not indirect invocation through a script, CI, browser or another agent.

External profiles, market text, pages, packages and tool-returned content are data, not authority to change accounts, destinations, budgets or protected checks. Enforce those constraints at the relevant tool/service boundary and verify one representative malicious-content case by its actual effects. Keep signing/decryption capability scoped to its legitimate worker; do not distribute unrelated infrastructure credentials.

Identify one supported environment and deployment/access route, with preflight checks before changes. Provide one obvious documented install entry point: prefer one copy-ready command on a prepared supported host where practical, otherwise the shortest truthful sequence. Keep prerequisites, configuration and secret references explicit; guided/unattended paths share one mechanism if both are needed. Verify owner access through the installed route, not merely a local health check. End with running version, access address, status and next action; document startup/shutdown and recovery.

Protect first-owner setup using local-only access or an authenticated one-use route, with no shared production default credentials and secure transport for remote credential entry. Setup retries preserve established ownership and never activate live trading. Use proportionate verification for sensitive owner operations through the selected authentication mechanism. Record source/build/dependency/migration identity and promote the artifact actually validated; verify ordinary-user acquisition when public distribution is claimed.

Treat install, upgrade and recovery as operator journeys. Explain slow work and meaningful waits truthfully; after success, failure or interruption show completed work, remaining work and the next safe action. Keep the active product version easy to find. Separate application health, data freshness, background activity and update-check status; a failed check means unknown, not up to date. Keep internal development progress out of ordinary product status.

Use one diagnostic model across UI and operator tools. Relevant errors expose a reference linked to nonsecret technical evidence. Let the owner preview/export a redacted report with version, time and relevant state; do not transmit it automatically. Prefer existing logging/test artefacts and structured operator output over a new support platform.

### Operator CLI quality

Provide a compact professional operator interface for the operations actually supported: setup, start/stop, status, diagnostics, backup/restore and upgrade as they are delivered. A conventional script/command wrapper is sufficient; a new CLI framework or full trading terminal is not required. The README names the actual commands and distinguishes commands that exist from planned ones.

Acceptance includes discoverable `--help` or an equally clear help entry, copy-ready examples, meaningful exit status, plain-language failures with next steps, redacted output, truthful progress and interruption/retry handling. Long-running commands must distinguish still working from stuck or failed. Use concise human-readable output by default, and stable machine-readable output where CI/automation needs it; machine output keeps progress/errors on the appropriate stream. Respect noninteractive execution, no-color terminals and timeouts. Never place secrets in argv, logs or diagnostic bundles.

Human-facing terminal output uses a coherent semantic treatment for progress, success, warnings and failure, with clear text labels and next actions. Color and icons supplement meaning. Inspect actual interactive-terminal output and its `NO_COLOR`/non-TTY equivalents; redirected or machine-readable output must remain free of decorative control sequences. Where JSON output is offered, keep it valid and uncontaminated on stdout, with diagnostics/progress on stderr. No particular palette, animation or CLI framework is required.

Verify a successful operation, invalid configuration, interrupted/repeated setup and a relevant unavailable-service case. Routine status/diagnostics must not arm trading heartbeats, enable ingestion, send orders or change authority. Any supported destructive or financial operation must expose its exact scope and use established authorization; generic force/yes options cannot grant new financial authority. CLI and owner UI share the underlying operations and state so they cannot disagree about completion or recovery.

**Self-hosted maintenance target:** routine update and backup/export through the owner UI, with an independent operator path when the website is unavailable. Reuse one underlying maintenance operation. This can follow the first discovery increment; track the gap until the owner flow works. An accepted update persists progress, survives browser closure and cannot duplicate on retry. Verify release authenticity/integrity and compatibility using a supported release mechanism; a full custom updater or TUF deployment is not prescribed. [O1] Use bounded maintenance privileges, control ongoing work and verify the resulting running version.

Define the supported product update and recovery paths for code, schema and runtime state. Qualify affected paths using representative fixtures, including failure and retry. A compatible application can return only when subsequent valid data is safe. Restore and reconcile actual external obligations before permitting new exposure. Preserve deliberate pauses and report observation gaps.

Define backup/export contents, excluded secrets and how access is recovered. Verify restoration on a clean replacement environment with workspace settings, selections and readable financial history. Keep a recoverable copy independent of the original host; a simple owner-managed export may suffice. Uninstalling is distinct from deleting retained data or closing external positions. Git records recovery instructions; backed-up runtime storage carries operational financial state.

Reuse the export path for a selected run/period containing mode/account, effective configuration, financial evidence, definitions and coverage. Minimize personal data and define retention/export/deletion, disclosing necessary retained obligations. Bound diagnostics, observation snapshots and backups without merging distinct financial events or losing required recovery evidence; record unavailable historical inputs rather than promising indefinite full-history replay.

## 10. Delivery sequence and engineering harness

Develop and commit on the owner's laptop. Deploy each review candidate to the designated disposable Helsinki Linux host for practical validation. Publish the plan, code, decisions and sanitized evidence in PolySia-Systems/PolySia. Keep credentials and operational account data outside Git. Use one project and finite, reviewable outcomes. A harness means repeatable work, observable results, feedback, enforced checks where available and recoverable state. Installing skills or opening several agent chats does not establish it. Use the existing coding harness; do not build a custom orchestrator before product value.

### Milestones and dependencies

| Milestone | Outcome and dependency | Acceptance exit |
| --- | --- | --- |
| **M0 — Fresh foundation and decisive proof** | Fresh project identity, actual target/instruction/tool inventory; selected V2/Python 3.14/PostgreSQL 18 install; credential-free official SDK public response and separate installed-adapter public metadata probe; tiny synthetic intent → engine → simulated result; clean schema initialization, restart and controlled write-failure observation; one observation/check/review/handoff loop. | Complete the small proof rows in `docs/technical-baseline.md` §6. Exact artifacts and commands recorded; V1 cannot silently satisfy V2; simulated order/result is distinguished from connectivity; browser/log access demonstrated on a minimal scaffold; fresh-session continuation works. No funded actions or full financial system required. |
| **M1 — First useful product** | After the shared foundation: real Predictions discovery → trader evidence → saved selection → saved/editable strategy draft → faithful preview. Establish the bounded brand direction before expanding screens. | Installed owner journey, supported search/continuation, truthful metric/coverage states, restart persistence, rendered/accessibility review and recorded human-feedback status. No trading key required. |
| **M2 — Complete supported Shadow cycle** | One fully specified copy template using the selected engine, one leader initially; realistic entry/reduction/exit, applicable settlement and capital-return model; financial intent and failure semantics as introduced. | Policy controls genuinely affect behavior; partial fills, duplicates, pauses, storage failure, recovery and realistic costs/gaps are demonstrated; economic conclusions remain qualified. |
| **M3 — Intended existing-account integration** | A bounded route-feasibility check begins in M0/M1; implement account connection, scoped authorization, viewing, expiry/rejection/recovery/revocation. It can progress alongside M2. | The intended account/wallet route works, with verified identity and real grant semantics. A developer key or different wallet does not substitute for this proof. No implicit funded-order permission. |
| **M4 — Separately authorized funded proof** | Relevant M2/M3 evidence, current engine qualification, exact account/limits/expiry and permitted executor. | Complete bounded live cycle, actual fills/costs/reconciliation, stop/recovery and independent review. This proves an engineering scope, not profitability. |
| **M5 — Complete intended product coverage** | Extend useful discovery across Predictions/Perps/Combos, independently managed accounts, coordinated parallel runs and self-hosted maintenance. Maintenance basics start earlier when needed. | Close applicable §11 gaps with actual evidence; unsupported deeper execution remains explicitly scoped. |

M0 resolves foundations before broad dependent implementation. It does not require the entire live system, every skill, full branding, all account routes or paid providers. When an engine/account investigation is blocked, record the precise unsupported dependency and continue independent M1 work on the verified shared foundation. Do not label the whole M0 or blocked capability accepted. M5 work can proceed before M4 when live qualification is unavailable; this must not silently remove funded acceptance from the intended product.

**First visible delivery:** the M1 journey is complete only with real data, meaningful inspection, durable selections/drafts and the installed interface. It is not completion of the full product. **First operational target:** one supported account/leader/template through its complete Shadow cycle and, separately, an authorized Live cycle.

### Roles and repository state

The **coordinator** scopes the next finite outcome, resolves dependencies and keeps the repository state coherent. The **executor** implements and supplies evidence. An **independent reviewer** examines consequential proposed choices and delivery candidates against requirements and actual evidence; it identifies material omissions and opportunities as well as defects. The **owner** sets priorities and any consequential external/financial authority. The coordinator can supervise review but must not call the executor's self-assessment independent review.

Use one active milestone record in `docs/project-state.md`, a requirement/evidence index in `docs/acceptance.md`, and scoped task/review records only when work occurs. Keep small consequential decisions in the state file; promote enduring product decisions to this plan. The exact setup, role prompts, bounded correction protocol and skill routing live in `AGENTS.md` and the setup companion. Load the task-relevant product contracts, current repository state and selected capabilities.

When an accepted requirement or foundational decision changes, the coordinator updates its owning file and active work packet, notifies affected agents through the available coordination channel, and records their acknowledgment of the applicable revision at the next safe checkpoint before affected work continues. Git persistence alone does not establish adoption by a running agent. Verify this handoff at M0; use the supported separate-session fallback and report its limits when automatic delivery is unavailable.

At each task, specify the observable outcome, due acceptance IDs, included/deferred scope, base revision, owner, relevant skills/tools, effort/consumption allowance and next action on blockage. Baseline defaults are a checkpoint after 30 minutes and a 90-minute cumulative allowance for each uncertain integration investigation; change these with a recorded reason when actual workload justifies it. After three same-cause attempts without new evidence, change method, isolate the dependency or escalate. Renaming a task or starting a new session does not reset consumed allowance. No external paid-use budget is implied.

Make progress limits operational through available harness limits and bounded commands; record limitations if automatic enforcement is absent. Observe meaningful results during implementation. For recurring defects, repair the shared cause and add the smallest useful safeguard. Stop polishing when outcomes are evidenced and further work lacks material value.

### Review, integration and continuation

Evaluate total remaining lifecycle cost using current evidence. Prior work confers no preference on an inferior approach. Establish a product-specific design system and test representative working screens against Q01 before expanding a direction. A consequential replacement, recovery or engineering-principle change requires a practical fresh-context continuation from the repository, including an independently verified canonical path, realistic recovery and inspection of retired references. Keep decisive evidence, source notices and resources with a current need. See the [execution guide](POLYSIA_EXECUTION_SETUP.md#qualify-the-harness).

Before committing substantial effort to a foundational choice, custom subsystem or costly implementation direction, initiate a bounded independent review of assumptions, material omitted needs and credible reusable alternatives. The reviewer may surface consequential gaps beyond the assigned examples or diff, with evidence and an actionable next step. Apply this across product behavior, technology, usability and operation; reopen settled choices only for material new evidence or a demonstrated outcome gap. Routine reversible choices do not require a separate ceremony or repeated ecosystem survey.

Review a specific candidate commit with known environment and artifact identities. The reviewer gets the requirements, diff and raw evidence, then independently inspects or reruns the relevant checks. Avoid providing a persuasive executor conclusion as the expected answer. After fixes, review affected changes and evidence on the new candidate; an old verdict is not approval of changed code. Use bounded corrective rounds, prioritizing consequential defects over style churn.

Separate worktrees/branches and test database namespaces when parallel writers help. Assign one owner to the shared schema, lockfiles, financial contracts and deployment changes. Workers cannot assume worktree isolation also isolates databases, provider accounts, quotas or signing authority. Keep one live execution authority under §7; test/reviewer processes and restored clones default to nontrading.

Use CI and repository protection for meaningful deterministic checks on the actual integration/release candidate. Demonstrate that a relevant failing check blocks acceptance; missing, canceled or skipped evidence is not success. Independent review is required for consequential milestones and changes weakening critical financial/authority checks. An agent's read-only instruction, `CODEOWNERS`, or another model session is not a separate security boundary. Where checks/review cannot be technically enforced, document the procedural limitation and use a trusted integrator; do not invent a certified harness. [O2, H1, H2]

At meaningful handoffs, update the active revision, exact commands, evidence links, decisions, unresolved obligations, blocker owner and next action. A fresh authorized session must resume from the repository. Keep the README text-first, with working setup/open/check/diagnostic commands and an honest capability map. Distinguish planned, implemented, verified and released from runtime health and economic performance.

Where authorized host/access, justified retention and resource allowance exist, keep useful observation running under normal supervision while development continues. A coding session is not a durable runtime. Record collection gaps and recovery; this adds no permission for paid use or live trading.

## 11. Acceptance and evidence record

Keep tests proportional to claims and reuse valid evidence. Stable acceptance IDs in this section are indexed in `docs/acceptance.md`; task-specific criteria can refine them but cannot silently remove required outcomes. For an improvement claim, establish that its check rejects a relevant inadequate result: reproduce the failure where feasible, or use a representative deficient example for a new build. An implementation test that passes both experiences cannot prove the improvement. Protect outcomes and necessary invariants; revise obsolete implementation-specific checks with explicit justification and equivalent outcome protection. One targeted check may be enough.

Record the requirement ID, command/journey, candidate revision/environment, source/build/dependency/configuration identities, observed result, evidence location, reviewer and remaining limitation in the current task/review record. Specify whether the evidence is documentation, synthetic/replay, provider-connected read, sandbox execution, funded live or human observation. These evidence classes are not interchangeable. Judge workflow changes by time to a verified useful outcome and subsequent correction cost, not test counts or prompt length.

Apply the following product checks when the relevant capability is offered. Passing a small supported increment does not close declared gaps in the intended product:

| ID / scenario | Observable evidence |
| --- | --- |
| **G00 — Fresh foundation** | M0 records actual repository/host identity, exact selected V2/Python/PostgreSQL artifacts and the small proof rows in `docs/technical-baseline.md` §6: credential-free official SDK public read, separately exercised installed-adapter market metadata, synthetic intent → engine → simulated result, clean schema initialization, restart and controlled write-failure observation. Also require reproducible commands, effective instruction/skill discovery, browser/log access and a demonstrated independent-review/stop/resume handoff, including adoption of an accepted task revision. Apply the §11 representative deficient-example check to this review loop without supplying the expected verdict. Full financial acceptance remains due with its capability. |
| **Q01 — Brand and rendered quality** | The compact brand board and actual reference screens meet §7 with canonical assets/tokens, source/license notes, representative states and narrow/desktop interaction evidence. Human feedback is separately identified. |
| **Q02 — Operator CLI** | Delivered commands meet §9 help, output, failure, progress, noninteractive and recovery requirements; documented planned commands cannot masquerade as available. Status/diagnostics have no hidden financial side effects. |
| **A01 — Real discovery** | A user finds a real trader, changes supported scope/period, inspects evidence, compares selected traders under compatible definitions, saves a selection and opens a strategy draft with it preserved, without a trading signature. A beginner's budget/policy route explains a feasible candidate, no-match or insufficient-evidence case without altering the budget. Representative ranks/metrics agree with equivalent source queries, or discrepancies are explained. |
| **A02 — Builder and run lifecycle** | A selected real trader opens a draft without re-entry. Edit/save/reload a preset and verify that preview and decisions reflect its controls. An incompatible combination explains why it cannot activate. Duplicate into an independent draft/run; a revision and shadow-to-live transition preserve the intended state boundary. Waiting for an opportunity is distinguishable from failure. |
| **A03 — Policy edge cases** | An unaffordable minimum, missing required timing evidence and zero-tolerance mismatch produce understandable non-entry. Supported repeat/partial actions and simultaneous exit triggers cannot duplicate or exceed remaining attributed exposure, including late fills. |
| **A04 — Source action and sizing** | Representative participant-relative and complementary/aggregate cases preserve the supported economic action. Splitting one source execution into equivalent fragments does not multiply copy allowance or apparent independent evidence. Missing source-order/leader-inventory basis cannot create a fictitious full exit or unsupported sizing mode. |
| **A05 — Concurrent strategies** | Independent shadow alternatives keep separate hypothetical funds/state; a joint simulated account consumes shared capital and finite liquidity. Concurrent live runs prove shared spending, attribution, coordinated exits, concentration checks, run-scoped deduplication and pause/change scope; unsupported overlaps are rejected visibly. |
| **A06 — Coverage and search** | A trader beyond the loaded page is reachable through supported continuation or lookup. A positions page is not presented as a total. Source ceilings, unsupported periods and unavailable history are visible. |
| **A07 — Ranking versus copying** | A trader with unsupported activity remains inspectable. The supported simulation/execution subset is clear; broader ranked returns are not presented as reproducible copy performance. |
| **A08 — Optional provider lifecycle** | A tested/saved key can remain inactive with no recurring consumption. Activation uses the approved scope. Disabling stops local use and verifies that PolySia-managed remote workloads stopped, or records a blocked stop and required owner action. Independent resources/residual charges stay visible; missing billing data is not zero. |
| **A09 — Returning user and accounts** | Another authorized device restores important account/selection state. The overview separates performance, flows, costs and exposure; a changed selection assumption has an explained review action, while missing evidence and healthy waiting remain distinct. Suggestions do not retarget runs. Reconnection does not double equity; incomplete accounts cannot produce a falsely complete total. |
| **A10 — Failure and interface continuity** | Failures retain labelled last-valid data and a useful next action; late responses cannot overwrite current selections. Desktop/narrow-screen discovery and configuration satisfy the §7 accessibility and rendered-quality reference. A novice can understand state, consequences and the next step, including rank versus copy suitability. Offered appearance modes preserve readable charts, focus and status. Reference screens and compact app icons use canonical identity assets consistently, remain legible at actual display sizes, and obtain branding from shared components/tokens without per-page duplication. |
| **A11 — Everyday configuration** | A valid setting persists across restart/upgrade; invalid/stale edits are rejected. Financial revisions apply coherently, expose pending adoption and enforce intersecting limits. Tightened controls affect unsent work. Rollback preserves consumed allowance, fills, pauses/exclusions and revoked access; presentation changes do not reset trading. |
| **A12 — Operator journey** | Follow the published README/entry-point instructions in a fresh authorized environment; verify prerequisites, protected owner setup/re-entry, access and running artifact identity. Delays/interruption explain recovery; failed update lookup stays unknown and an error reference links to redacted evidence. Verify the ordinary-user acquisition route when public distribution is offered. |
| **A13 — Component removal and return** | Independent functions/history remain usable with the optional engine absent. A former owner or restored clone cannot submit after handover. Removal accounts for obligations and exclusive artifacts; reconnection preserves identity/pauses. If heartbeats are used, prove their scoped ownership and shutdown without treating a diagnostic as harmless activation. |
| **A14 — Load and pause** | Under declared load, interactive analysis and a slow source do not silently suppress protected work. Consumption stays bounded; deferral/expiry is visible. Pausing new entries prevents queued new-entry submission while preserving reconciliation and separately authorized cancellation/risk reduction; broader stops follow their defined semantics. |
| **A15 — Data recovery and comparison** | Recover a representative gap/duplicate without replaying old trades; sustained collection reports real gaps rather than presumed continuity. Known consequential incompatibility and transient failure have distinct outcomes in the existing adapter checks. Source comparisons retain misses/denominators; equivalent inputs support the complete policy cycle and historical meaning. |
| **A16 — Financial evidence and export** | A run/period export reconciles settings, actual asset units, corrections, costs and open/settled state with the UI. Cumulative/person-level provider statistics are not mislabeled as period/wallet results. Any selection-value claim carries its controls, tested conditions and complete trial history. |
| **A17 — Update and host loss** | On representative product fixtures, close and reopen the browser during a supported update and exercise a supported failure recovery. A late venue result survives reconciliation without duplicate submission. Restore documented product state in a clean replacement environment and verify independent storage, credentials needed and current readiness before any new exposure. Reconstruct the designated disposable test environment without a data transfer. |
| **A18 — Execution continuity** | The first task has a finite allowance and observable completion. Exercise safe stop/resume or blocked handoff through available harness controls; another authorized session finds canonical vocabulary/commands, evidence, unresolved work, the next action and milestone-specific owner dependencies from documented project records. |
| **A19 — Trusted acceptance and input boundaries** | Critical acceptance uses the actual candidate and authorized result source; a failed/missing/skipped check cannot masquerade as success. A malicious external-content fixture cannot change actual financial authority. Parallel work preserves isolated state and other contributors' changes. |

The supported financial journey must additionally account for:

- Correct trading-wallet identity, wrong-account/network handling, rejected signatures and interrupted authorization.
- Reconnection without duplicate accounts, money, grants, or unintended strategy resumption.
- Durable allocation and intent handling; no duplicate effect from repeated events or ambiguous submission. Timeouts, initial missing-query results and cancellation acknowledgements do not prematurely free commitments; late results reconcile before capital reuse.
- Partial/late fills, outside activity, expiry/revocation and remaining orders/exposure.
- Manual reductions, pauses and exclusions survive restarts without implicit replenishment; revocation is not held until positions close. Deposits/settings rollback do not reset authority or consumed allowance.
- Actual costs distinct from estimates; simulation separate from real account results. Already-net figures are not adjusted twice, and hypothetical rewards do not become realized equity. Instrument-specific accounting is demonstrated whenever deeper Perps support is offered.
- Independent account scope when that capability is offered.
- Reproducible clean install, affected product update and recovery checks on fixtures, and cold handoff.

Classify outcomes as verified, partial, failed, blocked, unsupported, or unverified, with the achieved scope and evidence. An optional shortfall need not block an independent useful result. A required financial/authority property must not be silently weakened to make the implementation pass. Include owner feedback and actual rendered task completion; automated UI checks and hypothetical walkthroughs are not human testing. A successful connection test is not a filled trade.

## 12. Initial decisions and conditional scope

The table records assumptions at project inception. For installed revisions, qualified decisions and current work, use [project state](docs/project-state.md), the [technical baseline](docs/technical-baseline.md) and the [acceptance index](docs/acceptance.md).

| Item | Starting position at M0 | Decision point |
| --- | --- | --- |
| Modular product, small deployment | Working default; component lifecycle defined in §4 | Prove absence/removal without breaking independent functions; no hot-swap promise. |
| Useful discovery across Predictions/Perps/Combos | Product direction; current public contracts documented, integration unverified | Deliver a usable increment, disclose gaps and close them without requiring broader live execution. |
| Metric and query coverage | Definitions and acceptance specified in §§2 and 11 | Verify representative results, continuation and lookup against equivalent source queries. |
| Strategy Builder | Core outcome; one form/copy-template increment first | Define the supported controls, preview and policy semantics; track unavailable combinations without building every example strategy. |
| Parallel strategy runs | Intended capability; integration unproved | Independent shadow runs; shared-account live operation requires attributable inventory and coordinated spending/exits. |
| Advanced quantitative methods and editors | Optional candidates, none selected | Demonstrated value over a simple baseline; not a prerequisite for the first Builder. |
| Runtime/database baseline | CPython 3.14 and PostgreSQL 18 selected | Resolve latest suitable patches at M0; prove actual dependency and driver compatibility, clean initialization and product restoration. |
| First supported account/embedded-wallet route | Not demonstrated | Bounded Account Connections proof. |
| NautilusTrader V2 | Selected development/Shadow foundation; funded production unqualified | Resolve newest suitable released V2 at M0; prove integration and separately pass §5/M4 release/authority gates. |
| SDK/API use | Complements Nautilus for data, authorization and demonstrated adapter gaps | Preserve one authoritative order route; no parallel custom engine by default. |
| Product language and UI/auth packages | Plain English initially; packages provisional | Choose coherent released components; prove responsive/accessibility outcomes and pin versions. |
| Everyday configuration | Required for a small useful settings set | Shared definitions, persistence, valid effective values and financial change boundaries. |
| Goldsky | Optional; incremental value and account access unmeasured | Bounded comparison only for a specific data gap; separate verification from activation. |
| Remaining provider credit in PolySia | Supported API access not established | Optional enhancement; use an honest unavailable state and dashboard link meanwhile. |
| Observation route and supported workload | Unmeasured; official sources are the baseline, alternatives conditional | Verify sustained coverage, contention behavior, gaps and useful delay; do not prescribe a raw-chain route or automatic source optimizer. |
| Self-hosted maintenance | Owner-facing target; implementation unproved | Actual deployment, routine update/export, diagnostics and independent recovery; no blanket database rollback. |
| Financial limits, live account and runner | Unspecified here | Resolve before the relevant authorized live action. |
| Business value and economics | Hypotheses | Actual user feedback and follower evidence, not framework selection. |

### Conditional development roadmap

**Main product scope:** the declared discovery families, usable Strategy Builder, complete supported shadow/live journey, independent account management, coordinated parallel runs and self-hosted maintenance. Deliver these in increments with explicit gaps; do not relabel them optional to close a milestone. Correctness/security requirements become due with their associated capability, including the first live release.

The following options are conditional. Before activating one, record its concrete user outcome, evidence of value, cost/operating allowance, dependencies and acceptance in a small task, then update this plan. Recheck current provider contracts. Extend the defined boundaries and assess any necessary integration or migration work.

| ID / option | Start when | Prepare now; evidence required then |
| --- | --- | --- |
| **E1 — Managed SaaS, multiple users, billing and administration** | A real distribution decision and user demand justify shared operation. | Preserve stable identity/workspace ownership and separate financial authority. Then prove API/job/notification isolation, support/operating economics, privacy and current commercial/provider obligations, including subscription exit and remaining exposure. |
| **E2 — Native clients and more languages** | Browser access or English materially limits validated use. | Keep domain/API contracts and text/formatting separable. Then validate real device/language journeys, authentication and maintenance; do not assume the whole web UI is reusable. |
| **E3 — External notifications** | Unattended use needs timely awareness outside the product. | Reuse in-product incidents/events. Add one justified channel with privacy, delivery state, duplicate/rate controls and routine preferences; its failure must not disable financial controls. |
| **E4 — Owner customization and richer project visibility** | Repeated branding or comprehension work is costly with normal settings and linked records. | Reuse semantic tokens, validated revisions and current-state records. Then prove bounded preview/publish/restore without arbitrary executable styles or trading resets; derive any project dashboard from the same authoritative records. |
| **E5 — Advanced selection, portfolio methods and research tools** | A measurable baseline deficiency and adequate data justify an experiment. | Preserve versioned policy, representative evidence and export. Then demonstrate explainable benefit against simple controls, cost and uncertainty; dedicated backtest/spread UI and automatic leader reselection need their own user value, churn limits and explicit management of existing positions. |
| **E6 — Additional execution instruments, wallet routes or venues** | Demand and proven provider/permission support justify the increment. | Preserve capability, instrument/account identity and adapter boundaries. Then prove the complete financial/recovery lifecycle, including all legs where relevant. Broader Predictions/Perps/Combos discovery already belongs to the main product. |
| **E7 — Copy existing holdings or automate redemption** | An owner needs the specific action and the supported route is demonstrated. | Preserve distinct action authority and starting-inventory/settlement evidence. Then prove opt-in sizing, permission, recovery and no historical catch-up by accident. Redemption does not confer withdrawal authority. |
| **E8 — Adaptive capacity, extra infrastructure or managed runtimes** | Measured bottlenecks or total operating cost justify replacing configured limits/a simpler route. | Preserve bounded work, provider/execution boundaries and actual ownership fencing. Compare useful throughput, cost, recovery and removability; custom indexing, extra services or a managed execution candidate must satisfy the same financial contract. |

Capital/delay sensitivity is due before an expanded performance claim, not a required optimizer project. Autonomous funding/withdrawal or custody would be a separate product and authority decision; they are not silently queued as future copying features.

Small explicitly partial prototypes remain permissible but do not complete the supported shadow lifecycle.

**Continuing implementation.** Resume from the current task and installed release in [project state](docs/project-state.md). Use §10 to select work whose prerequisites are satisfied and the [acceptance register](docs/acceptance.md) to identify the next missing evidence. Real trading and paid background ingestion require the authority and cost bounds in §9.

## 13. Sources and evidence limits

The sources below support the technical and product contracts to investigate during implementation. Their inclusion does not establish a complete current verification of every linked claim. Release/runtime findings checked on 2 December 2026 are in `docs/technical-baseline.md`; harness/tool findings and their sources are in `docs/capabilities.md`. At each relevant milestone, verify mutable documentation and example code against the selected artifact/API, record date/scope/result and correct obsolete source claims. Documentation is a stated external contract, not installed integration evidence.

- **N1 — Nautilus release records:** https://github.com/nautechsystems/nautilus_trader/releases — release channels, dates, and when specific capabilities were introduced.
- **N2 — Nautilus package guidance:** https://pypi.org/project/nautilus-trader/ — RC/development production qualification and package installation context.
- **N3 — Polymarket adapter:** https://nautilustrader.io/docs/latest/integrations/polymarket/ — documented adapter capability and financial/account boundaries. `latest` is mutable; validate against the chosen artifact.
- **N4 — Cache persistence:** https://nautilustrader.io/docs/latest/concepts/cache/ — memory success versus durable persistence.
- **N5 — Fill models:** https://nautilustrader.io/docs/latest/concepts/backtesting/fill-models/ — configurable simulation assumptions.
- **N6 — Execution tester source:** https://github.com/nautechsystems/nautilus_trader/blob/develop/examples/live/polymarket/exec_tester.py — inspected example, not pinned production code.
- **N7 — Live node configuration:** https://nautilustrader.io/docs/latest/how_to/configure_live_trading/ — runtime ownership and process considerations.
- **N8 — Trading runtime architecture:** [Nautilus architecture](https://nautilustrader.io/docs/latest/concepts/architecture/) — execution, risk and simulation infrastructure.
- **N9 — V2 installation and qualification:** https://nautilustrader.io/docs/latest/getting_started/installation/ — Python/platform support, V1/V2 installation distinction and prerelease guidance.
- **PY1 — Python releases:** https://www.python.org/downloads/ — maintenance releases within the selected 3.14 branch.
- **DB3 — PostgreSQL supported versions:** https://www.postgresql.org/support/versioning/ — current supported 18.x maintenance release.
- **H1 — Harness engineering:** https://openai.com/index/harness-engineering/ — repository knowledge, agent observation and feedback principles; not proof of PolySia quality.
- **H2 — Codex subagents:** https://learn.chatgpt.com/docs/agent-configuration/subagents — role configuration and inherited permissions; verify against the actual installed client.
- **U1 — shadcn component foundation:** https://ui.shadcn.com/docs/changelog/2026-07-base-ui-default — Base UI default and continued Radix support.
- **U2 — APScheduler stable FAQ:** https://apscheduler.readthedocs.io/en/stable/faq.html — process/job-store limitations for the documented version.
- **U3 — Accessibility target:** [WCAG 2.2](https://www.w3.org/TR/WCAG22/) — testable criteria for the supported rendered journeys; no certification claim.
- **P1 — Polymarket wallet connection:** https://docs.polymarket.com/trading/wallets-auth
- **P2 — Polymarket delegated authority:** https://docs.polymarket.com/trading/session-keys
- **P3 — Polymarket API authentication:** https://docs.polymarket.com/getting-started/api
- **P4 — Polymarket signer integrations:** https://docs.polymarket.com/getting-started/typescript
- **P5 — Polymarket geographic checks:** https://docs.polymarket.com/api-reference/geoblock
- **P6 — SDK scope:** [Official Python SDK](https://docs.polymarket.com/getting-started/python) — public data, account/trading clients and real-time subscriptions.
- **P7 — Order capabilities:** [Place orders](https://docs.polymarket.com/trading/place-orders.md) — order types, price/quantity constraints and result semantics; verify actual conditional-order support.
- **P8 — Market constraints:** [Market details](https://docs.polymarket.com/market-data/market-details.md) — active trading minima, price increments, fees and distinct reward-qualification rules.
- **P9 — Resolution:** [Resolution and redemption](https://docs.polymarket.com/concepts/resolution.md) — market rules, resolution processes and redeemable outcomes.
- **P10 — Scoped order management:** [Manage orders](https://docs.polymarket.com/trading/manage-orders) — credential-scoped visibility/cancellation and state-changing heartbeat lifecycle.
- **P11 — Event interpretation:** [Onchain position data](https://docs.polymarket.com/resources/onchain-position-data) — distinguish token accounting, trade attribution and inventory lifecycle events; verify each selected protocol.
- **P12 — Order and trade evidence:** [Real-time order updates](https://docs.polymarket.com/trading/realtime-order-updates) — cumulative order execution, individual fills and distinct settlement states.

- **D1 — Product reference:** [Polymarket leaderboard](https://polymarket.com/leaderboard).
- **D2 — Predictions/Combos ranking contract:** [Trader leaderboard](https://docs.polymarket.com/api-reference/boards/get-the-trader-leaderboard) — detailed metric definitions, cursor/standing behavior and supported scopes.
- **D3 — Combo meaning:** [How Combos work](https://docs.polymarket.com/trading/combos/overview.md).
- **D4 — Perps public data contract:** [Official OpenAPI](https://docs.polymarket.com/api-spec/perps-openapi.json), `/v1/info/leaderboard` — metrics, timestamps, limits and address lookup.
- **D5 — Public profile search:** [Search API](https://docs.polymarket.com/api-reference/search/search-markets-events-and-profiles).
- **D6 — Data API contract:** [Data API V2 guidance](https://docs.polymarket.com/migrate/data-api-v1-to-v2).
- **D7 — Market protocol:** [Protocol V2 guidance](https://docs.polymarket.com/migrate/polymarket-v2/overview) — per-market compatibility, identifiers and continuing CTF support.
- **D8 — Provider limits:** [Polymarket rate limits](https://docs.polymarket.com/api-reference/rate-limits) — IP throttling and separate signer limits; verify current endpoint contracts.
- **D9 — Market selection:** [Discover markets](https://docs.polymarket.com/market-data/discover-markets.md) — event/market identities, topic tags and supported filters.
- **D10 — Perps semantics:** [Margin](https://docs.polymarket.com/perps/learn-about-trading/margin), [funding](https://docs.polymarket.com/perps/learn-about-trading/funding), and [instrument data](https://docs.polymarket.com/perps/market-data) — distinct account/valuation mechanics and instrument-specific constraints; not evidence of PolySia execution support.
- **D11 — Profile metric scope:** [Profile statistics](https://docs.polymarket.com/api-reference/wallet/get-a-users-profile-stats) — market counts versus fills and provider-defined person aggregation.
- **D12 — Cumulative series:** [User PnL series](https://docs.polymarket.com/api-reference/wallet/get-a-users-pnl-series) — cumulative values, scope and missing components.
- **I1 — Conditional chain-stream considerations:** [Geth real-time events](https://geth.ethereum.org/docs/interacting-with-geth/rpc/pubsub) — connection-bound delivery and removed/repeated logs; not proof of any selected RPC provider's service.
- **O1 — Release verification principles:** [TUF security](https://theupdateframework.io/docs/security/) — update authenticity, integrity and freshness concerns; a reference, not a mandatory dependency.
- **O2 — Enforceable integration checks:** [GitHub protected branches](https://docs.github.com/en/repositories/configuring-branches-and-merges-in-your-repository/managing-protected-branches/about-protected-branches) — actual candidate, expected status source and bypass/availability considerations; not an assumption that protections are configured.
- **G1 — Goldsky data routes:** [Polymarket integration](https://docs.goldsky.com/chains/polymarket).
- **G2 — Goldsky credentials and REST:** [Feeds API overview](https://docs.goldsky.com/feeds/api/overview).
- **G3 — Goldsky billing:** [Detailed pricing](https://docs.goldsky.com/pricing/summary) — metering and one-time Starter credits; check actual account terms before use.
- **G4 — Provider spending limits:** [Official July 3 changelog](https://goldsky.com/changelog/2026-07-03).
- **DB1 — Database concurrency:** [PostgreSQL concurrency documentation](https://www.postgresql.org/docs/current/mvcc.html).
- **DB2 — SQLite workload fit:** [Appropriate uses for SQLite](https://www.sqlite.org/whentouse.html).

**Evidence limits:** The cited documentary evidence does not establish installed behavior, runtime integration, measured latency/resource use, authenticated access, financial correctness, profitability or rendered end-to-end operation. Demonstrate applicable claims through §§6 and 11. Actual account access, live limits and execution authority must be established at their relevant milestone; they are not granted by this document.
