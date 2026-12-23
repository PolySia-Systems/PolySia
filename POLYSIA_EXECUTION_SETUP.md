# Execution and handoff

For the active assignment use [current state](docs/project-state.md), [authority](AGENTS.md), [setup](README.md#preview-discovery) and, for host loss or interrupted replacement, [recovery](docs/recovery.md).

## Assign work

Use the [Master Plan assignment and stop rules](POLYSIA_MASTER_PLAN.md#10-delivery-sequence-and-engineering-harness). For routine work in the qualified session, choose the shortest reliable method and the smallest check that can expose a mistake. Reuse matching evidence. No separate brief, tool survey, delegation or extra reviewer is due by default. Consequential work requires qualified implementation and independent review. For critical work also verify authority, safeguards, recovery and all affected guarantees before action.

| Responsibility or delegated role | Route |
| --- | --- |
| Routine coordination | Root session; [project defaults](.codex/config.toml). |
| Consequential planning/coordination | GPT-6.3 Astra xhigh; Max only for named consequential decision with reason. |
| `polysia_routine_executor` | [Routine implementation](.codex/agents/polysia-routine-executor.toml) within settled contracts. |
| `polysia_executor` | [Complex or high-risk implementation](.codex/agents/polysia-executor.toml) for architecture, protected finance, authority, security, recovery, shared schemas or uncertain cross-component work. Route directly when warranted. |
| `polysia_reviewer` | [Independent review](.codex/agents/polysia-reviewer.toml) in fresh context for each due gate, including consequential and final acceptance. |
| Cleanup, evidence collection, deep audit | Built-in [support defaults](.codex/config.toml), not independent acceptance. Justified lighter high/medium effort only for bounded low-risk support. |

Named TOMLs own delegated settings. Preserve qualified pins until comparable outcomes justify change. Confirm the coordinator override separately. At dispatch verify actual role, model, effort, context origin and checkout. Recheck affected settings on change. On drift suspend and reload the trusted checkout. If a setting is unavailable, use a supported separate session with the approved settings, scope and revision or report the gap.

Delegate only for shorter critical path, focus or independent proof. Group coupled edits; adjust depth/concurrency for actual slots, quotas and contention. Parallel writers: separate worktrees/ports/data, one writer for shared financial contracts, schema, locks and deployment. Worktrees share host privileges/provider limits; record actual isolation. Review: nontrading namespace, actual read-only access where available, no signing credentials.

Start eligible CI/observation early, continue independent work during bounded waits; native Goals when required/useful within allowance. Track effort, wall time and observable credits separately; reserve review/correction/integration. Apply [cumulative stops](POLYSIA_MASTER_PLAN.md#10-delivery-sequence-and-engineering-harness) before dispatch; no unapproved costs. Require acknowledgment of changed consequential foundation before dependent work.

### Execute

For handoffs give the goal, due criteria, revision, owners, worktree, boundaries and stop. Exclude the earlier transcript. Verify the affected environment, permissions and [capabilities](docs/capabilities.md). Acknowledge changed instructions at a safe checkpoint. Choose the sequence and tools that prove the outcome within these limits.

- Apply the [reuse policy](POLYSIA_MASTER_PLAN.md#7-reuse-policy-for-the-rest-of-the-product) before substantial new work. Reopen settled decisions only on material evidence.
- For defects trace the first wrong decision and affected consumers. Pair a rejecting case with a valid neighbor. Respect cumulative stops and report any stalled path and distinct next step.
- Check affected behavior through the normal entry point, including [rendering](docs/product-interaction-requirements.md#required-check), installed effects, logs and recovery where applicable. Reconstruct only disposable data from canonical sources. Retire obsolete paths and exclusive consumers after equivalent proof. Protect records, obligations, evidence and notices.
- Keep each change coherent. Record [evidence](POLYSIA_MASTER_PLAN.md#11-acceptance-and-evidence-record) and remaining limits in the owning task or contract. Close completed handoffs.

### Review

Use named independent reviewer for due gates. Challenge alternatives, removals, consumers and financial/authority invariants at depth proportional to risk. For UI exercise installed task with realistic data, recovery, accessibility and narrow/desktop layouts. Distinguish performed checks from inspected reports/assumptions. Report requirement/gap, severity, evidence, effect and corrective direction; reuse unchanged proof, recheck affected integrated scope. Never self-accept; record revision, verdict and all failed/unverified/blocked criteria.

## Edit and test the workspace

Prepare only the dependencies needed by the selected checks using [locked local setup](README.md#preview-discovery). Discovery: [acceptance](docs/acceptance.md#discovery-rankings-and-comparisons), [owners](docs/architecture.md#discovery-delivery); reproduce affected task narrow and desktop. [Browser config](frontend/playwright.config.ts): two isolated local/CI workers, installed effects serial. Inspect `frontend/test-results` before overwritten; receipt has named Discovery hashes. Never commit generated captures/logs.

After integration confirm GitHub merge, fetch `origin/main`, compare topic/main trees. Start from current main; squash/fetch alone does not reset base or obligations. Preserve unique work; never reset dirty/divergent checkout. Retire verified merged local branch only with authority and no unique work/worktree consumer; no implied remote deletion.

Root, prepared shell, no fixture/CI overrides:

```sh
python tools/check.py
```

`--preview` selects only. Active staged/unstaged/untracked work takes priority; clean retry covers branch and failed work. Only successful clean full-branch check earns checkpoint. `--since <full-commit-id>` narrows only after checkpoint on same branch/base; invalid fails or broadens. Empty delta on changed branch reports outstanding work, no pass. Nothing due runs nothing. Read owner, imports, selected commands, pending criteria; fix first failure and rerun. Incomplete groups persist in Git directory; changed revision broadens. Exit 2 = incomplete coverage. Missing standard library modules remain due. Local success is partial; never test live target.

| Change | Affected checks |
| --- | --- |
| Guidance | Check local links and anchors, requirement IDs and role bindings. A retired guide alone needs no product suite. Packaged notices require a frontend build. Confirm effective routing in the client when it changes. |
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

For unknown impact/release use unfiltered [required CI](.github/workflows/ci.yml) on exact PR revision. Keep first failure/repro; group repeats by assertion/revision/environment/cause. Follow [CI qualification](#ci-qualification) for the installed image, detached core and physical recovery. Preserve ordered effects within each installation. Keep privileged steps out of personal checkouts.

For local Shadow and Execution, set `POLYSIA_REPLAY_FILE` to a new absolute file in a writable, private temporary directory. Run Shadow first. Mount its result read-only at `/tmp/replay.json` in the test receiver. Use the same host file, QA project and release for Execution. A new Shadow run needs an unused path. [Preflight](frontend/tests/target.mjs) checks the path and handoff before browser work. The receiver checks the database match.

Before database fixtures verify physical isolation of Compose/database/socket/app/worker/writers/credentials. Exact disposable project (`polysia-ci` or `polysia-` name with distinct `qa` segment), loopback origin, expected 40-hex revision. Verify ready Shadow, Live disabled, embedded revision; explicitly pass project, revision and opt-in flags. CI owns releases and commands.

Within seven-day receipt retention retrieve `release-receipt-<run>-<attempt>`; match exact revision, image, locked source hashes and all four browser digests. Separately verify provenance, required step conclusions, inventories and teardown.

## Qualify the harness

After a change to architecture, recovery or engineering practice, give an independent reviewer a neutral practical task at immutable revision, authorized environment, need and success criteria. Have it find owner, perform smallest meaningful check and explain limits. Exclude initiator transcript, proposed implementation and expected findings. Recovery drill: [prerequisites](tools/tests/recovery.py), fresh credential-free QA with only database running.

High impact: compare valid and hidden deficient variant in disposable checkout/response. Record detected/missed defects, correction and decisive reproducible input. Correct material miss and rerun fresh; preserve valid regressions. For routing verify loaded config, discovery/dispatch, actual model/effort, independent review and fallback on installed client before adoption. Compare accepted outcome, scope/settings, corrections, elapsed effort and consumption including review/rework on comparable baseline/candidate tasks. Record in existing evidence; state gaps, no unmeasured savings/equivalence claim. Preserve approved pins and gates.

## Resume

Check [current state](docs/project-state.md), relevant [acceptance rows](docs/acceptance.md), active task, Git state/revision, running environment and pending obligations. Resume only authorized active mission; at stop report boundary/next action and await owner when required. For changed host/capabilities consult [catalog](docs/capabilities.md) and [runtime](docs/technical-baseline.md). Verify designated disposable Helsinki host, ownership and reprovision authority before rebuilding. No secrets in transcripts; public research needs no private credentials, paid/funded effects require explicit scope.

## CI qualification

Use `python tools/check.py --preview` to see local scope. Product Python needs the release interpreter and locked Grimp. In frontend, use the pinned Node version and `npm run contracts` before graph selection. Local diagnostics cannot replace Repository check. When comparing an export across systems, use `git -c core.autocrlf=false archive` to preserve the committed bytes.

Quick Install, host and frontend checks start together. The installed test image runs the offline architecture diagnostic. The full backend still executes every required case. The serial reference and the parallel trial share [the same checks](tests/ci/lane.sh). Run the CI workflow manually with the parallel input to compare them on the same revision. Keep `POLYSIA_PARALLEL_TRIAL` unset for serial PR and main runs until the [trial criteria](docs/acceptance.md#ci-qualification-trial) pass. Set it to `true` for parallel runs. Unset it and rerun the full workflow to roll back. Rerun all jobs together because evidence cannot cross attempts.

### After a merge

Only the [protected base verifier](tests/ci/reuse.py) can confirm integration. It checks a same-repository PR against its exact base, head, merged tree and complete successful workflow. Only application source changes can reuse that run. Missing proof, a direct push or a change to tests, contracts, workflows or build inputs requires full qualification.

For an eligible merge, read `integration.json` and retrieve the original candidate by its artifact ID within seven days. Verify the ZIP digest before opening it. Use its `source.tar` and `app.tar.zst` together. Check the original revision in `polysia/release.txt` and the loaded Docker image ID against the receipt. Keep the original identity. If the artifact has expired or a new build is needed, run the full workflow manually on the intended revision. Set `POLYSIA_FORCE_FULL=true` to disable shortcuts.

Only separately approved, non-operational notes under `docs/notes/` can use the documentation check. Set `POLYSIA_DOCS_APPROVED=true` only after reviewing their scope. Deletions, renames, mixed changes, guidance and shipped files require full checks. Documentation results cannot qualify a product.
