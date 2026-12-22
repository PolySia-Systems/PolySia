# Execution and handoff

Start at [project state](docs/project-state.md) and check [authority](AGENTS.md). Use [local setup](README.md#preview-discovery) for edits. Use [recovery](docs/recovery.md) after host loss or interrupted replacement. Verify the host, ownership and reprovisioning access before rebuilding a designated disposable Helsinki project. Protect unrelated resources and external obligations.

## Assign work

Scope the outcome, due criteria, exact base, owner, allowed environment and effects, allowance and stop condition in the existing task or handoff; no separate paperwork for routine work. Choose work, routing and verification by complexity, uncertainty, consequence and total cost per accepted outcome.

Negligible, low and moderate-risk work defaults to a direct route in the current qualified session when sufficient: load relevant context, make the bounded change and run the smallest decisive affected check. Do not delegate, repeat a capability survey or require a separate review solely for routine reversible work. Keep named role pins for delegated work; measure comparable bounded tasks before proposing any change to pins. High-risk or consequential work uses the qualified owner and independent review at the affected boundary, including failure and recovery. Critical work also requires verified authority, safeguards, recovery and full validation of affected guarantees before acting. Preserve all mandatory product, authority, evidence and qualification requirements at every level.

| Responsibility | Model and reasoning | Route |
| --- | --- | --- |
| Routine coordination | GPT-6.3 Astra high | Default root session; ordinary dispatch, progress and handoff. |
| Consequential planning and coordination decisions | GPT-6.3 Astra xhigh | Select xhigh explicitly. Reserve Max for a named consequential decision with a recorded reason. |
| Routine implementation | Named role pin | [Routine executor](.codex/agents/polysia-routine-executor.toml); bounded features, fixes, UI and tests within understood, settled contracts. |
| Complex or high-risk implementation | Named role pin | [Core executor](.codex/agents/polysia-executor.toml); consequential architecture, protected financial/authority, security, recovery, shared schema/contracts, or uncertain cross-component work. Route here directly when the risk warrants it; do not require a failed Sol attempt. |
| Independent review, including consequential and final acceptance | Named role pin | [Reviewer](.codex/agents/polysia-reviewer.toml); one role, fresh independent context for each due review, depth proportional to risk and evidence. |
| Cleanup and evidence collection | GPT-6.2 Sol xhigh (default) | Suitable built-in support agent; scoped hygiene, dependency/reference tracing, or evidence acquisition, not independent acceptance. Lighter supported effort only as justified below. |
| Deep audit | GPT-6.2 Sol xhigh | Suitable support agent for substantial investigation or analysis; use the reviewer for independent acceptance. |

When routing is needed, compare the [project defaults](.codex/config.toml) and live role mappings with the linked TOML pins and available efforts. Named roles take their model and effort from those files. Verify the coordinator launch override separately. A parseable effort may be unavailable and a role may override a spawn request. Suspend suspect dispatch, reload the trusted checkout in a fresh session and resolve missing or conflicting mappings. After a routing or checkout change confirm model, effort, context origin and checkout in client invocation metadata.

Only bounded, low-risk built-in Sol support may use a justified lower effort such as high or medium. Keep named pins. If dispatch is unavailable use a supported separate session with the approved settings, scope and revision. Otherwise record the gap and advance independent work. Escalate only affected routine work to the core route when consequences, uncertainty or stalled progress warrant it.

**Scheduling** · Delegate independent work when it materially shortens the critical path, improves focus or provides required independent evidence; do not create dispatch overhead for a direct task. Group coupled edits. Adjust scheduling, route, depth and concurrency within policy without routine approval. Account for actual harness slots, contention and quotas. Give parallel writers separate worktrees, ownership, ports and data. Assign one writer to shared financial contracts, schema, locks and deployment. Worktrees share host privileges and provider limits. Record actual isolation. Use a nontrading namespace for review, enforce read-only access where available and exclude signing credentials.

**Allowance** · Apply the [Master Plan limits](POLYSIA_MASTER_PLAN.md#10-delivery-sequence-and-engineering-harness) and tighter assignment bounds. Start eligible CI and observation early. Advance other work during bounded waits or checkpoint. Use supported native Goals where required or helpful within the same outcome, criteria and limits. Track active effort, wall time and observable credits separately. Reserve review, correction and integration time. No unapproved costs or inferred balances. Carry failed rounds across routes and sessions. Enforce the stop before another assignment, report the trigger and required owner decision, and change method within bounds. Further rounds on the stopped approach require explicit owner authorization. Record the reason and allowance when adapting a permitted default. Keep missing critical proof open. Escalate only owner-only scope, cost, authority and irreversible decisions. Obtain acknowledgment of a consequential foundation revision before dependent work resumes.

### Execute

Give each participant the goal, due acceptance IDs, revision, relevant contracts, assigned worktree, boundaries and stop condition. Exclude earlier transcripts. Check the actual host, Git state, permissions and [available capabilities](docs/capabilities.md). Acknowledge changed instructions at the next safe checkpoint before affected work resumes. Follow the [clean source restriction](AGENTS.md) for new interface design.

1. Apply [reuse policy](POLYSIA_MASTER_PLAN.md#7-reuse-policy-for-the-rest-of-the-product) with the qualified baseline and locks. Compare deletion, supported reuse and keeping the current path. Test the smallest representative case on exact inputs. Consider recovery, lifecycle cost and untested limits. Reopen decisions on material evidence. Require a demonstrated gap before adding machinery.
2. Group failures by the first wrong decision. Trace affected consumers and state what would disprove the fix. Start with a cheap failing case, a valid neighbor, repair and a different example where warranted. Apply the [cumulative stop rules](POLYSIA_MASTER_PLAN.md#10-delivery-sequence-and-engineering-harness) across handoffs. Report stalled attempts with evidence and the smallest different next step.
3. Exercise the normal entry and affected installed behavior, logs, rendering and recovery as applicable. Reconstruct disposable state from canonical schema and fixtures. Retire obsolete paths and exclusive consumers once equivalent protection is proved. Protect actual records, authority, obligations, evidence and notices. Update checks and guidance together.
4. Commit coherent changes. Follow the [evidence record](POLYSIA_MASTER_PLAN.md#11-acceptance-and-evidence-record). Return exact revision, environment, commands, observed effects by ID, raw evidence pointers, limits and next action. Update the owning contract and current task, notify affected roles and preserve only current continuation facts. Close completed threads.

### Review

Use the named independent reviewer for every due gate. Group coherent claims, challenge material omissions and compare alternatives before costly commitments. Match depth to consequence and uncertainty. Trace removals through consumers and require a current reason for retention. Check financial and authority invariants. Follow [practical qualification](#qualify-the-harness) on the exact candidate. For UI, independently exercise a real task, recovery and accessibility on narrow and desktop installed views with realistic data.

Separate checks performed from inspected reports, claims and assumptions. For each finding give the requirement or proposed gap, severity, evidence, consequence and smallest corrective direction. Prioritize material defects over style. Reuse unchanged evidence, rerun affected checks after integration and require fresh judgment on changed scope, material evidence or unresolved decisions. Never accept your own implementation. Record the verdict faithfully with revision, failed, unverified and blocked criteria.

## Edit and test the workspace

For a Discovery change, start with the [user decision and regression cases](docs/acceptance.md#discovery-rankings-and-comparisons) and the [implementation owners](docs/architecture.md#discovery-delivery). Reproduce the affected task on a phone and desktop. Group fixes by shared cause before the local check. Reuse unchanged evidence and add the failing interaction to the closest case.

The [browser configuration](frontend/playwright.config.ts) runs isolated cases with two workers locally and in CI. Installed effects stay serial. Inspect the local captures under `frontend/test-results` before another run replaces them. The CI receipt includes their named Discovery hashes. Do not commit generated screenshots or local logs.

Before new work after integration, confirm the preceding PR's merge in GitHub, fetch `origin/main` and compare the finished topic and current main trees. A clean merged topic is not a fresh base after a squash merge. Start new work from current `origin/main` (on an appropriate new branch), retaining any unique or unfinished work; never reset a dirty or divergent checkout. Retire merged local branches only after verifying merge, unique work, worktrees and deletion authority. No remote deletion is implied. Fetching alone does not change an old topic's merge base or clear Git-derived outstanding checks.

After [locked setup](README.md#preview-discovery) activate the same Python environment. In a local shell without fixture or CI overrides run this from the checkout root.

```sh
python tools/check.py
```

Use `--preview` for selection only. An active edit selects local commands. Outstanding target and unclassified work includes the accumulated branch even after a restart. With no edits, branch delta or unfinished work the selector runs nothing and earns no evidence. A read-only assignment starts at the applicable evidence rows. For a smaller diagnostic use `--since <full-commit-id>` after a successful clean branch check on this same branch and comparison base. An empty delta on a changed branch reports outstanding work without rerunning tests or crediting a pass. Invalid checkpoints fail or broaden. This never narrows final qualification. Reserve effective dispatch checks for routing changes. For ordinary edits run affected controls locally, for consequential work also review the boundary independently, and for integration run the entire required workflow. Active staged, unstaged and untracked paths take priority over the accumulated branch diff. On a clean retry include the full branch and any failed edit. Only a clean check covering the entire branch earns a checkpoint. Read the owner, affected imports, commands and remaining obligations. Correct the first failure and run the same command. An incomplete group is recorded in this checkout’s Git directory for the next run. A revision change broadens the comparison. Exit 2 signals incomplete local coverage. Tests that directly need unavailable standard library modules remain due on Linux. Even success is partial. Never point diagnostics at a live target.

- For policy edits, begin with [pricing](polysia/pricing.py), [strategy terms](polysia/strategy_policy.py) and [authority](docs/architecture.md#decision-rights). Follow the selected tests to callers and independent expected outcomes.
- The component host exercises real controls without a workspace. Mixed edits also build and run the affected pages. Use `npm run build` in `frontend` for a standalone build. It verifies or regenerates contracts before compilation. After an API change use `python -m polysia.api.export` from the root, then `python -m polysia.api.export --check`. Review the wire diff before changing the fingerprint.
- For browser membership changes run `npm run required -- inventory` in `frontend`. Compare full title paths by mode and account for successors before updating reviewed digests in [the runner](frontend/tests/check-browser.mjs). A filtered run is diagnostic only. Controlled, research, Shadow and execution must match independently. [Installed partitions](frontend/tests/partitions.json) stay due on verified targets. Installed-only spec edits typecheck and lint locally and leave installed coverage due (exit 2).
- For harness edits compare the same base and candidate revisions. Set `BASE_SHA` to the verified comparison commit. Run the following from the root using the workflow's Node version.

```sh
node tests/host/required-host.js
python3 -m tests.required_unittest tools/tests
python3 -m tests.coverage_changes "$BASE_SHA" HEAD
```

Define required Python tests in unconditional module-level classes with distinct, explicit test methods. Generate inputs inside methods using subtests or Hypothesis and use native fixtures, ordinary inheritance and IsolatedAsyncioTestCase for async bodies. Use literal titles for native Node cases. Host tests also require assertion plans. The coverage report lists Python declarations and bodies and host Node titles and plans. In `frontend` use `npm run architecture`, `npm run verify-contracts` and `npm run verify-browser`. Review title changes against the [native runner](tests/host/required-host.js) before updating the corresponding digest. Direct filtered Node runs are partial diagnostics. Independently compare sources, fixture and workflow changes, and actual results. Map removals, renames, exclusions and weaker assertions to a verified successor or justified retirement. Reject hidden, conditional, generated or selectively omitted required tests.

### Full Repository check

For unknown impact and every release decision use the unfiltered [required workflow](.github/workflows/ci.yml) on the actual PR revision. Keep the first failure and its reproduction command. Group repeats by assertion, revision, environment and cause. Host checks and browser preparation overlap Quick Install. The job tests the installed image, detached core and physical recovery. Research, backend, Shadow, execution and recovery share ordered effects. Never reorder those writes or copy privileged CI steps into a personal checkout.

Before enabling database fixtures, verify physical isolation of the Compose resources, database, socket, app, worker, writers and credentials. Select the exact disposable project (`polysia-ci` or a `polysia-` name with a distinct `qa` segment), its loopback origin and the intended 40-hex source revision. Verify ready Shadow identity with Live disabled and the embedded revision. Explicitly pass the project and revision to the test process alongside its applicable opt-in flags. Follow the [required check](.github/workflows/ci.yml) for released versions, environment and commands.

For seven days after the run, retrieve `release-receipt-<run>-<attempt>`. Match the exact revision, application image and locked source hashes. Separately verify trusted check provenance, required step conclusions and test inventories. A receipt can exist before teardown completes.

## Qualify the harness

For the isolated restart and restore drill, follow the [recovery test prerequisites](tools/tests/recovery.py) on a fresh credential-free QA installation with only its database running.

After changing an architectural rule, recovery policy or engineering practice, give an independent reviewer a neutral practical task. Supply the immutable revision, authorized environment, need and success criteria. Have it find the responsible source, execute the smallest meaningful check and explain the evidence and remaining limits. Keep the initiator's transcript, preferred implementation and expected findings out of the brief.

For high-impact changes, sample a real acceptable case and a deliberately deficient variant in a disposable checkout or controlled response. Keep the expected outcome with the coordinator. Record what the evaluator detected, any missed defect and the correction. Preserve a decisive input and rerun command. If the verifier misses a material discrepancy, correct the source of the failure and rerun with a fresh context. Protect valid individual regression cases when consolidating suites.

For routing changes, verify the loaded configuration, actual role discovery/dispatch, effective model/effort, independent review and applicable fallback on the installed client before adoption. Use the smallest representative real tasks and existing qualification records; combine valid proof rather than create a separate benchmark project. Record accepted outcome, scope, effective settings, corrections, elapsed time and available consumption, including review/rework. Compare materially comparable evidence before claiming equal quality or savings; if a comparison is unavailable, state that limit. Correct or reconsider a route when quality or total effort regresses, preserving approved model/effort constraints and all existing gates.

## Resume

Read [project state](docs/project-state.md), the relevant [acceptance rows](docs/acceptance.md) and the active work packet. Check Git status and revision, the running environment and outstanding obligations. Resume only an owner-authorized active mission. At a stop, wait for the owner to assign the next action. If an owner decision is needed, identify the concrete boundary and continue independent work. Record status at handoff with the next actionable step and redacted evidence.

For changed capabilities or host setup, consult the [capability catalog](docs/capabilities.md) and [qualified runtime](docs/technical-baseline.md). Public research normally needs no credential. Additional private access, paid services or funded operations require their applicable scope. Never paste secrets into a session or repository.
