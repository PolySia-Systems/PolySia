# Execution and handoff

For the active assignment use [current state](docs/project-state.md), [authority](AGENTS.md), [setup](README.md#preview-discovery) and, for host loss or interrupted replacement, [recovery](docs/recovery.md).

## Assign work

Use the [Master Plan assignment and stop rules](POLYSIA_MASTER_PLAN.md#10-delivery-sequence-and-engineering-harness); no separate routine paperwork. Default to direct bounded work in the qualified session for negligible, low and moderate risk: relevant context, smallest decisive check. No compulsory delegation, capability resurvey or extra reviewer solely for routine work. Consequential/high risk uses qualified implementation and independent review; critical work also verifies authority, safeguards, recovery and all affected guarantees before action.

| Responsibility | Route |
| --- | --- |
| Routine coordination | Root session; [project defaults](.codex/config.toml). |
| Consequential planning/coordination | GPT-6.3 Astra xhigh; Max only for named consequential decision with reason. |
| Routine implementation | [Routine executor](.codex/agents/polysia-routine-executor.toml): settled contracts. |
| Complex or high-risk implementation | [Core executor](.codex/agents/polysia-executor.toml): architecture, protected financial/authority, security, recovery, shared schema/contracts or uncertain cross-component work. No obligatory failed routine attempt. |
| Independent review, including consequential and final acceptance | [Reviewer](.codex/agents/polysia-reviewer.toml): fresh context per due gate. |
| Cleanup, evidence collection, deep audit | Built-in [support defaults](.codex/config.toml), not independent acceptance. Justified lighter high/medium effort only for bounded low-risk support. |

Named TOMLs own delegated settings; preserve qualified pins until comparable outcomes justify change. Confirm effective coordinator override separately. Before delegated work confirm actual role settings/mapping; on dispatch or checkout change verify invocation, model, effort, context origin and checkout. On drift suspend, reload trusted checkout and resolve. Parseable effort need not be available. If unavailable, use supported separate session with approved settings/scope/revision or report gap.

Delegate only for shorter critical path, focus or independent proof. Group coupled edits; adjust depth/concurrency for actual slots, quotas and contention. Parallel writers: separate worktrees/ports/data, one writer for shared financial contracts, schema, locks and deployment. Worktrees share host privileges/provider limits; record actual isolation. Review: nontrading namespace, actual read-only access where available, no signing credentials.

Start eligible CI/observation early, continue independent work during bounded waits; native Goals when required/useful within allowance. Track effort, wall time and observable credits separately; reserve review/correction/integration. Apply [cumulative stops](POLYSIA_MASTER_PLAN.md#10-delivery-sequence-and-engineering-harness) before dispatch; no unapproved costs. Require acknowledgment of changed consequential foundation before dependent work.

### Execute

Brief goal, due criteria, revision, owners, worktree, boundaries and stop; exclude earlier transcript. Verify host, Git, permissions and [capabilities](docs/capabilities.md); acknowledge changed instructions at safe checkpoint.

1. [Reuse policy](POLYSIA_MASTER_PLAN.md#7-reuse-policy-for-the-rest-of-the-product): compare removal, reuse and keeping current path on smallest representative inputs; no new machinery without demonstrated gap.
2. Trace first wrong decision and consumers; reject plausible wrong case, pair valid neighbor, fix and test a different case where warranted. Respect cumulative stops; report stalled path and smallest different next step.
3. Exercise normal entry and affected installed behavior, logs, rendering and recovery. Reconstruct only disposable data from canonical sources; remove obsolete paths/exclusive consumers after equivalent proof. Protect records, obligations, evidence and notices.
4. Commit coherent changes. Update owning contract/task with [evidence](POLYSIA_MASTER_PLAN.md#11-acceptance-and-evidence-record), notify affected roles and close completed threads.

### Review

Use named independent reviewer for due gates. Challenge alternatives, removals, consumers and financial/authority invariants at depth proportional to risk. For UI exercise installed task with realistic data, recovery, accessibility and narrow/desktop layouts. Distinguish performed checks from inspected reports/assumptions. Report requirement/gap, severity, evidence, effect and corrective direction; reuse unchanged proof, recheck affected integrated scope. Never self-accept; record revision, verdict and all failed/unverified/blocked criteria.

## Edit and test the workspace

Use [locked local setup](README.md#preview-discovery). Discovery: [acceptance](docs/acceptance.md#discovery-rankings-and-comparisons), [owners](docs/architecture.md#discovery-delivery); reproduce affected task narrow and desktop. [Browser config](frontend/playwright.config.ts): two isolated local/CI workers, installed effects serial. Inspect `frontend/test-results` before overwritten; receipt has named Discovery hashes. Never commit generated captures/logs.

After integration confirm GitHub merge, fetch `origin/main`, compare topic/main trees. Start from current main; squash/fetch alone does not reset base or obligations. Preserve unique work; never reset dirty/divergent checkout. Retire verified merged local branch only with authority and no unique work/worktree consumer; no implied remote deletion.

Root, prepared shell, no fixture/CI overrides:

```sh
python tools/check.py
```

`--preview` selects only. Active staged/unstaged/untracked work takes priority; clean retry covers branch and failed work. Only successful clean full-branch check earns checkpoint. `--since <full-commit-id>` narrows only after checkpoint on same branch/base; invalid fails or broadens. Empty delta on changed branch reports outstanding work, no pass. Nothing due runs nothing. Read owner, imports, selected commands, pending criteria; fix first failure and rerun. Incomplete groups persist in Git directory; changed revision broadens. Exit 2 = incomplete coverage. Missing standard library modules remain due. Local success is partial; never test live target.

| Change | Affected checks |
| --- | --- |
| Policy | [Pricing](polysia/pricing.py), [terms](polysia/strategy_policy.py), [authority](docs/architecture.md#decision-rights), selected callers and independent expected outcomes. |
| Component/API | Component host without workspace; mixed edits build/affected pages. In frontend `npm run build` verifies/regenerates contracts. After API change use `python -m polysia.api.export` and `python -m polysia.api.export --check`; review wire diff before fingerprint update. |
| Browser membership | In frontend `npm run required -- inventory`; compare full title paths by mode and successors before changing [runner digests](frontend/tests/check-browser.mjs). Controlled, research, Shadow and execution match independently. [Installed partitions](frontend/tests/partitions.json) stay due on verified targets; installed-only spec edits typecheck/lint locally, leave installed coverage due (exit 2). Filters are diagnostic only. |

For harness edits compare exact base/candidate; set BASE_SHA to verified base; use workflow's Node and Python:

```sh
node tests/host/required-host.js
python3 -m tests.required_unittest tools/tests
python3 -m tests.coverage_changes "$BASE_SHA" HEAD
```

Required Python: unconditional module-level classes, distinct explicit methods, native fixtures/inheritance, subtests/Hypothesis inside methods, IsolatedAsyncioTestCase for async. Node: literal titles and host assertion plans. Compare reported Python declarations/bodies and Node titles/plans with [native runner](tests/host/required-host.js) before digest updates. From frontend run `npm run architecture`, `npm run verify-contracts`, `npm run verify-browser`. Independently compare sources, fixtures, CI and observed results. Map removed/renamed/excluded/weakened assertions to verified successor or justified retirement; no hidden, conditional, generated or selectively omitted tests.

### Full Repository check

For unknown impact/release use unfiltered [required CI](.github/workflows/ci.yml) on exact PR revision. Keep first failure/repro; group repeats by assertion/revision/environment/cause. CI owns ordering: host/browser prep overlaps Quick Install; installed image, detached core, physical recovery and ordered research/backend/Shadow/execution/recovery effects. Never reorder writes or copy privileged steps into personal checkout.

Before database fixtures verify physical isolation of Compose/database/socket/app/worker/writers/credentials. Exact disposable project (`polysia-ci` or `polysia-` name with distinct `qa` segment), loopback origin, expected 40-hex revision. Verify ready Shadow, Live disabled, embedded revision; explicitly pass project, revision and opt-in flags. CI owns releases and commands.

Within seven-day receipt retention retrieve `release-receipt-<run>-<attempt>`; match exact revision, image and locked source hashes. Separately verify provenance, required step conclusions, inventories and teardown.

## Qualify the harness

After architectural, recovery or engineering-practice change give independent reviewer a neutral practical task at immutable revision, authorized environment, need and success criteria. Have it find owner, perform smallest meaningful check and explain limits. Exclude initiator transcript, proposed implementation and expected findings. Recovery drill: [prerequisites](tools/tests/recovery.py), fresh credential-free QA with only database running.

High impact: compare valid and hidden deficient variant in disposable checkout/response. Record detected/missed defects, correction and decisive reproducible input. Correct material miss and rerun fresh; preserve valid regressions. For routing verify loaded config, discovery/dispatch, actual model/effort, independent review and fallback on installed client before adoption. Compare accepted outcome, scope/settings, corrections, elapsed effort and consumption including review/rework on comparable baseline/candidate tasks. Record in existing evidence; state gaps, no unmeasured savings/equivalence claim. Preserve approved pins and gates.

## Resume

Check [current state](docs/project-state.md), relevant [acceptance rows](docs/acceptance.md), active task, Git state/revision, running environment and pending obligations. Resume only authorized active mission; at stop report boundary/next action and await owner when required. For changed host/capabilities consult [catalog](docs/capabilities.md) and [runtime](docs/technical-baseline.md). Verify designated disposable Helsinki host, ownership and reprovision authority before rebuilding. No secrets in transcripts; public research needs no private credentials, paid/funded effects require explicit scope.
