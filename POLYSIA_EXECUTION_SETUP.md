# Execution and handoff

Start at [AGENTS.md](AGENTS.md), [current state](docs/project-state.md) and [locked setup](README.md#preview-discovery). The [Master Plan](POLYSIA_MASTER_PLAN.md#10-delivery-sequence-and-engineering-harness) owns assignment, cumulative stops and authority; [capabilities](docs/capabilities.md) owns tool discovery; [recovery](docs/recovery.md) owns host loss and interrupted replacement.

## Assign work

Routine: work directly using the shortest reliable method and smallest discriminating check; reuse matching evidence. No mandatory survey, separate brief, delegation or extra reviewer. Consequential: qualified implementation and independent review. Critical: also verify authority, safeguards, recovery and all affected guarantees before action.

| Role | Route |
| --- | --- |
| Routine coordination | Root session; [.codex defaults](.codex/config.toml). |
| Consequential coordination | GPT-6.3 Astra xhigh; Max only for named consequential decision with reason. |
| polysia_routine_executor | [Settled contracts](.codex/agents/polysia-routine-executor.toml) |
| polysia_executor | [Complex/high-risk implementation](.codex/agents/polysia-executor.toml): architecture, protected finance, authority, security, recovery, schemas, uncertain cross-component work. |
| polysia_reviewer | [Independent review](.codex/agents/polysia-reviewer.toml) in fresh context for each due gate, including final acceptance. |
| Support | [Built-in defaults](.codex/config.toml) for cleanup, evidence, audit, not acceptance. Lighter high/medium effort only for bounded low-risk work. |

TOMLs own delegated settings. At dispatch verify role/model/effort, context origin, trusted checkout and coordinator override; recheck on change. On drift suspend/reload. If unavailable use a separate session with approved settings, scope and revision or report the gap. Qualify changes before adoption.

Delegate for shorter critical path, focus or independent proof; group coupled edits and match concurrency to actual slots/quotas/contention. Separate worktrees/ports/data for parallel writers, one writer for shared finance, schema, locks/deployment. Worktrees share host privileges/provider limits; record actual isolation. Review in nontrading namespace with enforced read-only access where available and no signing credentials.

Start eligible CI/observation early; work independently during bounded waits. Native Goals when required/useful within allowance. Track effort, wall time and observable credits separately; reserve review/correction/integration. Apply cumulative stops before dispatch, no unapproved costs. Acknowledge changed consequential foundations before dependent work.

### Execute

Handoff only goal, criteria, revision, owner, worktree, boundaries and stop; never previous transcript. Verify environment, authority and relevant tools. Acknowledge changed instructions at safe checkpoint.

- Apply [reuse policy](POLYSIA_MASTER_PLAN.md#7-reuse-policy-for-the-rest-of-the-product); reopen settled choices only on material evidence.
- Trace first wrong decision and consumers. Pair rejecting case with valid neighbor. Stop/report stalled paths per cumulative limits.
- Verify actual entry, [rendered task](docs/product-interaction-requirements.md#required-check), installed effects, logs and recovery as applicable. Retire obsolete paths/exclusive consumers after equivalent proof; protect obligations/notices. Rebuild only disposable data.
- Keep changes coherent and record [evidence and remaining limits](POLYSIA_MASTER_PLAN.md#11-acceptance-and-evidence-record) at owner; close handoff.

### Review

Independent reviewer challenges alternatives, removals, consumers and finance/authority invariants at risk-proportionate depth. Apply the [required check](docs/product-interaction-requirements.md#required-check) to affected decisions in the installed UI with realistic data. Separate actual checks, inspected reports and assumptions. Report gap/requirement, severity, evidence, effect and correction; record revision, verdict and failed/unverified/blocked criteria. Recheck changed integrated scope; no self-acceptance.

## Edit and test the workspace

Prepare only selected dependencies from [setup](README.md#preview-discovery); run from root of prepared shell without fixture/CI overrides:

```sh
python tools/check.py
```

`--preview` selects only. Active staged/unstaged/untracked work takes priority; clean retry covers branch and failed work. Clean successful full-branch check earns checkpoint. `--since <full-commit-id>` narrows only from matching branch/base checkpoint; invalid fails or broadens. Empty delta on changed branch reports pending work, not pass. Nothing due runs nothing. Read commands, owner/imports and pending criteria; fix first failure and rerun. Incomplete groups persist in Git dir; changed revision broadens. Exit 2 = incomplete coverage. Missing stdlib remains due; never test a live installation.

| Change | Focused checks |
| --- | --- |
| Guidance | Links, anchors, requirement IDs, role bindings; verify effective routing when changed. A retired guide alone needs no local product suite; deletion broadens affected qualification. Packaged notices need frontend build. |
| Policy | [Pricing](polysia/pricing.py), [terms](polysia/strategy_policy.py), [authority](docs/architecture.md#decision-rights), selected callers and independent expected outcomes. |
| Component/API | Component host without workspace; mixed edits build/affected pages. Discovery [owners](docs/architecture.md#discovery-delivery), [evidence](docs/acceptance.md#discovery-rankings-and-comparisons) and [rendered checks](docs/product-interaction-requirements.md#required-check). `npm run build` verifies/regenerates contracts; API changes: `python -m polysia.api.export` and `python -m polysia.api.export --check`, review wire diff before fingerprint update. |
| Browser membership | In frontend `npm run required -- inventory`; compare full title paths by mode, successor and [runner digests](frontend/tests/check-browser.mjs). Controlled/research/Shadow/execution match independently. [Installed partitions](frontend/tests/partitions.json) stay due on verified targets; installed-only spec edits typecheck/lint locally (exit 2). Filters diagnostic only. |

[Browser config](frontend/playwright.config.ts) owns two isolated workers and serial installed effects. Inspect `frontend/test-results` before overwritten; receipt has named Discovery hashes. Never commit generated logs/captures.

For harness edits use exact base/candidate and workflow Node/Python; set BASE_SHA to verified base:

```sh
node tests/host/required-host.js
python3 -m tests.required_unittest tools/tests
python3 -m tests.coverage_changes "$BASE_SHA" HEAD
```

Python: unconditional module-level classes, explicit distinct methods, native fixtures/inheritance, subtests/Hypothesis inside methods, IsolatedAsyncioTestCase for async. Node: literal titles and assertion plans. Compare reported declarations/bodies/titles/plans to [native runner](tests/host/required-host.js) before digest updates. Frontend: `npm run architecture`, `npm run verify-contracts`, `npm run verify-browser`. Independently compare sources, fixtures, CI and observed results. Map removed, renamed, excluded or weakened assertions to verified successor/justified retirement; no hidden/conditional/generated/selectively omitted tests.

### Full Repository check

For unknown impact/release use unfiltered [required CI](.github/workflows/ci.yml) on exact PR revision. Keep first failure/repro; group repeats by assertion/revision/environment/cause. [CI qualification](#ci-qualification) owns release evidence. Preserve ordered effects within a shared installation, keep privileged steps out of personal checkouts.

Local Shadow and Execution: new absolute `POLYSIA_REPLAY_FILE` in writable private temp directory. Run Shadow first; mount result read-only at `/tmp/replay.json` in the installed test process. Same file, QA project and release for Execution; new path for new Shadow. [Preflight](frontend/tests/target.mjs) verifies handoff, the fixture verifies the database handoff. The execution test uses a separate synthetic account. A matched replay never authorizes an order.

Database fixtures: verify physically isolated Compose/database/socket/app/worker/writers/credentials; exact disposable project (`polysia-ci` or name with distinct `qa` segment prefixed `polysia-`), loopback origin, expected 40-hex revision. Verify ready Shadow, Live disabled and embedded revision; explicitly pass project/revision/opt-ins.

After integration confirm GitHub merge, fetch `origin/main`, compare topic/main trees. Start from current main, preserve unique work; squash/fetch alone does not reset base/obligations. Never reset dirty/divergent checkout. Retire merged local branch only with authority and no unique work/worktree consumer; no implied remote deletion.

## Qualify the harness

After changes to architecture, recovery or engineering practice, give an independent reviewer a neutral practical task at immutable revision, authorized environment and success criteria. Have it find owner, perform smallest meaningful check and explain limits. Exclude initiator transcript, proposed implementation and expected findings. [Recovery drill](tools/tests/recovery.py): credential-free disposable QA with only DB running.

High impact: compare valid and hidden deficient variant in disposable checkout/response. Record detected/missed defects, correction and decisive reproducible input; correct miss and rerun fresh, preserving valid regressions. For routing verify loaded config, discovery/dispatch, actual model/effort, reviewer independence and fallback on installed client. Compare accepted outcome, scope/settings, corrections, elapsed effort and consumption including review/rework on comparable baseline/candidate tasks. Record in existing evidence, state gaps; no unmeasured savings/equivalence claim. Preserve approved pins/gates.

## Resume

Check current state, acceptance rows, active task, Git state/revision, running environment and pending obligations. Resume only authorized active mission. At stop report boundary/next action and await owner when required. For changed host/capabilities consult catalog/runtime. Verify designated disposable Helsinki host, ownership and reprovision authority before rebuilding. No secrets in transcripts; paid/funded effects require explicit scope.

## CI qualification

Product Python needs release interpreter and locked Grimp; frontend graph needs pinned Node and `npm run contracts`. Local diagnostics cannot replace Repository check. Use `git -c core.autocrlf=false archive` to preserve committed bytes.

Quick Install, host and frontend checks start together. Discover host identities on the runner and backend identities in the offline test image. Keep the early architecture check. Four [independent jobs](tests/ci/lane.sh) qualify the same build against [acceptance](docs/acceptance.md#ci-qualification). Backend runs the complete backend inventory. Rerun all jobs together when a new attempt is required.

Within seven-day retention retrieve `release-receipt-<run>-<attempt>`. Verify exact revision, images, locked inputs, all four browser digests, provenance, required conclusions, aggregate inventories and teardown. Check the account, Discovery and recovery files against their receipt digests.

### After a merge

Only [protected verifier](tests/ci/reuse.py) confirms exact same-repository PR base/head/merged tree/complete successful workflow. Only application source changes may reuse. Missing proof, direct push or tests/contracts/workflow/build changes require full qualification.

Eligible merge: read `integration.json`; retrieve original candidate by artifact ID within seven days, verify ZIP digest before opening. Use its `source.tar` and `app.tar.zst` together; match `polysia/release.txt` and loaded image ID with receipt. Preserve original identity. Expired artifact or new build requires full workflow on intended revision. `POLYSIA_FORCE_FULL=true` disables shortcuts.

Only separately approved non-operational `docs/notes/` may use documentation check with `POLYSIA_DOCS_APPROVED=true`. Deletions, renames, mixed changes, guidance and shipped files require full checks. Documentation results cannot qualify a product.
