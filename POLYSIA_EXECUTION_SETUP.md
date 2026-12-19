# Execution and handoff

Check [source, installation, access and open gates](docs/project-state.md). Follow [setup and diagnostics](README.md#run-the-development-release) or [recovery after interruption or host loss](docs/recovery.md). Qualify on isolated fixtures. Before rebuilding the designated disposable Helsinki test environment, verify host, ownership and reprovisioning access. Coordinate writers and protect unrelated resources and external obligations.

## Assign work

The coordinator specifies the outcome, due criteria, exact base, owner, allowed environment and effects, allowance and stop condition. Choose work, routing and verification by complexity, uncertainty, consequence and total cost per accepted outcome. Preserve product, authority, evidence and independent acceptance requirements.

| Responsibility | Model and reasoning | Route |
| --- | --- | --- |
| Routine coordination | GPT-6.3 Astra high | Default root session; ordinary dispatch, progress and handoff. |
| Consequential planning and coordination decisions | GPT-6.3 Astra xhigh | Select xhigh explicitly. Reserve Max for a named consequential decision with a recorded reason. |
| Routine implementation | GPT-6.2 Sol xhigh | [Routine executor](.codex/agents/polysia-routine-executor.toml); bounded features, fixes, UI and tests within understood, settled contracts. |
| Complex or high-risk implementation | GPT-6.3 Astra high | [Core executor](.codex/agents/polysia-executor.toml); consequential architecture, protected financial/authority, security, recovery, shared schema/contracts, or uncertain cross-component work. Route here directly when the risk warrants it; do not require a failed Sol attempt. |
| Independent review, including consequential and final acceptance | GPT-6.3 Astra xhigh | [Reviewer](.codex/agents/polysia-reviewer.toml); one role, fresh independent context for each due review, depth proportional to risk and evidence. |
| Cleanup and evidence collection | GPT-6.2 Sol xhigh (default) | Suitable built-in support agent; scoped hygiene, dependency/reference tracing, or evidence acquisition, not independent acceptance. Lighter supported effort only as justified below. |
| Deep audit | GPT-6.2 Sol xhigh | Suitable support agent for substantial investigation or analysis; use the reviewer for independent acceptance. |

Before dispatch, compare the effective [project defaults](.codex/config.toml), named role files and live role mappings in the trusted checkout with the table and available model efforts. Check the coordinator launch override separately. A configuration can parse with an unavailable effort, and a pinned role can override a spawn request. Suspend dispatch on a stale, conflicting or unknown mapping. Reload the trusted checkout in a fresh session without launching the suspect route. After a routing or checkout change, verify the effective model, effort, context origin and checkout from client invocation metadata before relying on an agent.

For low-risk, bounded built-in Sol support, the coordinator may explicitly select a lower supported effort when sufficient (e.g. high or medium for a simple scan); retain xhigh for substantial audits, uncertainty or demanding support. This is not permission to lower named execution/review pins, substitute models or weaken acceptance. If dispatch/settings are unavailable, use a separate fresh session with the same scope, revision and approved settings when supported; otherwise record the affected limitation and continue eligible work.

If routine implementation reveals a consequential decision, protected boundary or repeated no-progress attempts, route only the affected scope to the core executor as warranted; preserve useful work, evidence and cumulative allowance. Do not require a failed routine attempt before routing difficult work. One reviewer role serves every due independent gate, not one shared review session: give it the applicable exact candidate and scope, permit deeper investigation when the risk changes, and use another fresh review only when required by the gate, changed scope/evidence or unresolved independent judgment. No automatic routine-to-consequential handoff, duplicate full review, or self-acceptance. Preserve valid evidence; recheck affected changes against the new candidate. This section owns routing; reconcile active assignment references against the approved policy without changing product scope, authority or required gates.

**Adaptive execution.** Proactively delegate independent work when it reduces the critical path, improves focus or adds meaningful independent evidence. Keep coupled writes and short dependent steps together; do not spawn an agent per micro-task or force parallelism. The coordinator may group, split, reorder, change the route within this policy and vary agent count and review depth without routine owner approval. Prefer parallel exploration, evidence and tests; parallel writers need separate worktrees, ports, data and distinct ownership. Shared financial contracts, schema, lockfiles and deployment have one writer. Choose concurrency from actual harness capacity, quotas and resource contention, not a fixed target or recursive fan-out. A worktree or role does not isolate privileges, provider quota or trading accounts; review uses an isolated nontrading namespace, no signing credentials and enforced read-only access where available. Record actual isolation.

**Context and consumption.** Give each agent only a compact brief and relevant sources. Exclude prior transcripts. Return results, limits and raw evidence pointers. Reuse verified evidence and close completed threads. Start eligible CI, builds, tests and observations early. Use native bounded waits, advance independent work or checkpoint. Use supported native Goals for substantial multi-stage work where required or useful. Bound the whole goal by the authorized outcome, acceptance criteria and stop conditions.

Track observable usage and credits, active effort and wall time separately. Reserve review, correction and integration capacity. Never infer hidden balances or add unapproved costs.

**Executor brief (both implementation routes).** Work in the assigned checkout. Establish the applicable current behavior and due criteria from authorized source. For a fresh interface design, use the clean core, current requirements and owner-provided direction without consulting earlier interface implementations or design evidence. Compare the smallest credible reuse with the alternative, make the bounded change and run it through its normal entry point. Commit the candidate and return the exact revision, environment, commands, observations, known limitations and remaining work. For a replacement, verify the required outcome, remove obsolete consumers and reconstruct disposable state. Qualify affected product recovery with fixtures. Never change scope to obtain a pass.

**Reviewer brief.** Use fresh independent context for the due scope, without the executor verdict or click path. From the given candidate, base, requirements and raw artifacts, determine what the user can do and what can fail. Rerun decisive affected checks; deepen consequential cases and challenge material opportunities, omissions and assumptions. Tie proposed expansion to an applicable requirement or substantiated material risk; synthetic evidence is valid when it demonstrates a relevant failure. For UI, use realistic data and the installed build, with narrow and desktop views. Group coherent claims where one review suffices; never skip required gates, weaken evidence or accept a stale candidate. Record the result, gaps, permission limits and revision. Leave implementation and acceptance requirements to their owners.

Apply the Master Plan checkpoint, cumulative investigation and no-progress limits and stronger mission-specific bounds. The coordinator enforces the mandatory correction-round stop before further assignments on the stopped approach, reports the trigger and decision to the owner, and carries the count and cumulative effort across routes and sessions in existing task or handoff records. Further rounds on that approach require explicit owner authorization within a bounded allowance. Adapt only permitted defaults with a recorded decision-changing reason and remaining allowance. Change method on stalled work, isolate blockers and advance eligible independent work. Stop polish without material benefit; missing critical evidence stays open. Escalate only owner-only scope, authority, cost or irreversible decisions. On any consequential foundation change, obtain acknowledgment of the owning revision before affected work continues.

The required Repository check installs a Git archive through Quick Install. It executes native host and Python discovery, verifies the loopback target and tests the exact installed application image with the locked, network-disabled backend harness.

Before enabling database fixtures, verify physical isolation of the Compose resources, database, socket, app, worker, writers and credentials. Select the exact disposable project (`polysia-ci` or a `polysia-` name with a distinct `qa` segment), its loopback origin and the intended 40-hex source revision. Verify ready Shadow identity with Live disabled and the embedded revision. Explicitly pass the project and revision to the test process alongside its applicable opt-in flags. Follow the [required check](.github/workflows/ci.yml) for released versions, environment and commands.

## Edit and test the workspace

After the [locked setup](README.md#run-the-development-release), run `python tools/check.py` from the checkout. Use `--preview` for selection only. It follows current Python and TypeScript imports from staged, unstaged and new paths relative to HEAD. With no active edit it compares with the merge base of origin/main. Fetch the current base first. The command displays consumers, commands and remaining coverage. Run outside CI with no target overrides. It never authorizes installation, private reads or a release.

A failure leaves the unfinished selection in this checkout’s Git directory. Correct the cause and run the same command. A changed revision broadens the comparison. Exit 2 indicates unavailable or incomplete local coverage. For database fixtures, unknown scope and release decisions use the unfiltered [Repository check](.github/workflows/ci.yml). Keep the first error and the actual reproduction command.

For browser membership changes, run `npm run required -- inventory` in frontend. Compare full title paths by mode against the previous inventory and account for each successor before changing its reviewed digest in `tests/check-browser.mjs`. A filtered Playwright run is diagnostic only. The controlled, research, Shadow and execution partitions must all match independently.

From the repository root, use the workflow's Node version for the native host guard. Use the same base and candidate revisions for inventory comparisons.

```sh
node tests/host/required-host.js
python3 -m tests.required_unittest tools/tests
python3 -m tests.coverage_changes "$BASE_SHA" HEAD
```

For delivery or unknown impact, use the complete Repository check. Preserve the first failure and group repeats by assertion, revision, environment and cause. For seven days after the run, retrieve `release-receipt-<run>-<attempt>`. Match the exact revision, application image and locked source hashes. Separately verify trusted check provenance, required step conclusions and test inventories. A receipt can exist before teardown completes.

Define required Python tests in unconditional module-level classes with distinct, explicit test methods. Generate inputs inside methods using subtests or Hypothesis and use native fixtures, ordinary inheritance and IsolatedAsyncioTestCase for async bodies. Declare required native Node cases with literal titles and assertion plans. The coverage report lists Python declarations and bodies and native Node titles and plans. Independently compare sources, fixture and workflow changes, and actual results. Map removals, renames, exclusions and weaker assertions to a verified successor or justified retirement. Reject hidden, conditional, generated or selectively omitted required tests.

## Qualify the harness

For the isolated restart and restore drill, follow the [recovery test prerequisites](tools/tests/recovery.py) on a fresh credential-free QA installation with only its database running.

After changing an architectural rule, recovery policy or engineering practice, give an independent reviewer a neutral practical task. Supply the immutable revision, authorized environment, need and success criteria. Have it find the responsible source, execute the smallest meaningful check and explain the evidence and remaining limits. Keep the initiator's transcript, preferred implementation and expected findings out of the brief.

For high-impact changes, sample a real acceptable case and a deliberately deficient variant in a disposable checkout or controlled response. Keep the expected outcome with the coordinator. Record what the evaluator detected, any missed defect and the correction. Preserve a decisive input and rerun command. If the verifier misses a material discrepancy, correct the source of the failure and rerun with a fresh context. Protect valid individual regression cases when consolidating suites.

For routing changes, verify the loaded configuration, actual role discovery/dispatch, effective model/effort, independent review and applicable fallback on the installed client before adoption. Use the smallest representative real tasks and existing qualification records; combine valid proof rather than create a separate benchmark project. Record accepted outcome, scope, effective settings, corrections, elapsed time and available consumption, including review/rework. Compare materially comparable evidence before claiming equal quality or savings; if a comparison is unavailable, state that limit. Correct or reconsider a route when quality or total effort regresses, preserving approved model/effort constraints and all existing gates.

## Resume

Read [project state](docs/project-state.md), the relevant [acceptance rows](docs/acceptance.md) and the active work packet. Check Git status and revision, the running environment and outstanding obligations. Resume only an owner-authorized active mission. At a stop, wait for the owner to assign the next action. If an owner decision is needed, identify the concrete boundary and continue independent work. Record status at handoff with the next actionable step and redacted evidence.

For changed capabilities or host setup, consult the [capability catalog](docs/capabilities.md) and [qualified runtime](docs/technical-baseline.md). Public research normally needs no credential. Additional private access, paid services or funded operations require their applicable scope. Never paste secrets into a session or repository.
