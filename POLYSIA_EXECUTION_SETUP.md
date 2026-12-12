# Execution and handoff

The [current state](docs/project-state.md) identifies the working revision, installed release, Helsinki access route and outstanding obligations. The [operator guide](README.md#run-the-development-release) gives setup, startup and diagnostics. For host loss or an interrupted release, use the [recovery guide](docs/recovery.md). Use an isolated fixture database for qualification. The designated Helsinki test data is disposable. Verify the host, reprovisioning access and ownership before reconstruction, coordinate active writers and protect unrelated resources and external obligations.

## Assign work

The coordinator sets the observable outcome, due acceptance criteria, exact base, owner, allowed environment/effects, allowance and stop condition. Within the approved policy, choose the work packet, route and verification depth by complexity, uncertainty, consequence and total cost per accepted outcome. All routes preserve applicable product, authority, evidence and independent acceptance requirements.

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

**Context and consumption.** Give each agent a compact brief and task-relevant source/evidence, not the complete prior transcript or unrelated instructions. Return decisive results, limitations and raw evidence pointers; reuse verified evidence and close completed threads when no useful continuation remains. Start eligible CI/build/test/observation early; use native bounded completion/wait controls, advance independent work or checkpoint instead of active polling. Use supported native Goals for substantial measurable multi-stage work where the assignment requires it or it materially helps; keep the authorized outcome, acceptance and stop bounds, not a goal per small step. Observe actual available usage/credits, active effort and wall time separately; reserve review, correction and integration capacity. Do not infer hidden balances or add unapproved costs.

**Executor brief (both implementation routes).** Work in the assigned checkout. Show the prior user-visible behavior and due criteria. Compare the smallest credible reuse with the alternative, make the bounded change and run it through its normal entry point. Commit the candidate and return the exact revision, environment, commands, observations, known limitations and remaining work. For a replacement, verify the required outcome, remove obsolete consumers and reconstruct disposable state. Qualify affected product recovery with fixtures. Never change scope to obtain a pass.

**Reviewer brief.** Use fresh independent context for the due scope, without the executor verdict or click path. From the given candidate, base, requirements and raw artifacts, determine what the user can do and what can fail. Rerun decisive affected checks; deepen consequential cases and challenge material opportunities, omissions and assumptions. Tie proposed expansion to an applicable requirement or substantiated material risk; synthetic evidence is valid when it demonstrates a relevant failure. For UI, use realistic data and the installed build, with narrow and desktop views. Group coherent claims where one review suffices; never skip required gates, weaken evidence or accept a stale candidate. Record the result, gaps, permission limits and revision. Leave implementation and acceptance requirements to their owners.

Apply the Master Plan checkpoint, cumulative investigation and no-progress limits and stronger mission-specific bounds. The coordinator enforces the mandatory correction-round stop before further assignments on the stopped approach, reports the trigger and decision to the owner, and carries the count and cumulative effort across routes and sessions in existing task or handoff records. Further rounds on that approach require explicit owner authorization within a bounded allowance. Adapt only permitted defaults with a recorded decision-changing reason and remaining allowance. Change method on stalled work, isolate blockers and advance eligible independent work. Stop polish without material benefit; missing critical evidence stays open. Escalate only owner-only scope, authority, cost or irreversible decisions. On any consequential foundation change, obtain acknowledgment of the owning revision before affected work continues.

The required Repository check installs a Git archive through Quick Install. It runs native unittest discovery in the network-disabled test image, then seeds the isolated app and runs deterministic Chromium cases, including the offline production bundle. The browser receipt reconciles the unfiltered spec inventory with the executed cases. Only cases requiring current public data use the `@public-provider` tag. Use `npm test -- --grep @public-provider` in `tests/browser` for their separate qualification.

Before enabling database fixtures or server-backed browser tests, verify physical isolation of the Compose resources, database, socket, app, worker, writers and credentials. Select the exact disposable project (`polysia-ci` or a `polysia-` name with a distinct `qa` segment), its loopback origin, and the intended 40-hex source revision from the exported build. Every installed suite and the Fast Refresh proxy check ready Shadow identity, Live disabled and embedded revision. Docker database test commands must explicitly pass the project and revision through to the test process in addition to the applicable opt-in flags. See the [required check](.github/workflows/ci.yml) for the locked test dependencies and exact environment. Offline intercepted fixtures can run independently without a server.

## Edit and test the workspace

From the repository root, use the Node and npm versions in `frontend/package.json`. These commands build the generated validators and production bundle and exercise the offline research fixture.

```sh
npm --prefix frontend ci --engine-strict --ignore-scripts --no-audit --no-fund
npm --prefix frontend run lint:hooks
npm --prefix frontend run build
npm --prefix tests/browser ci --engine-strict --ignore-scripts --no-audit --no-fund
(cd tests/browser && npx --no-install playwright install chromium --only-shell)
npm --prefix tests/browser run test:offline
```

For warm correction runs after locked setup use `npm --prefix tests/browser run feedback -- host` from the root. Replace `host` with `offline` or `builder` to rerun the previous failure and related risks. Each run checks tracked edits against HEAD and prints timings. Host runs the native Node and Python host checks. Offline regenerates validators, lints hooks, builds the production bundle and runs every intercepted Research case. Builder runs the deterministic Builder and editor suites on the **verified isolated release** with the QA variables below. Rebuild and reverify the intended revision after changes. Keep Fast Refresh and installed evidence separate.

Run every affected scope. For unknown impact or delivery, require the complete Repository check including backend, seeded browser journeys and inventory reconciliation. A focused pass cannot qualify delivery. Preserve the first failure. Group repeats by assertion, revision, environment and evidence under one owner. Compare matched browser, OS, fonts, viewport, scale and locale before diagnosing pixels. The failed-run artifact retains synthetic Research PNG diffs up to 2 MiB each and numeric layout deltas for Research and Builder for seven days. Keep traces and private content out of uploads.

For seven days after browser reconciliation, retrieve `release-receipt-<run>-<attempt>` from that run. Match the attempt, tested revision, application image and shipped UI and lockfile hashes to independent evidence. Verify the trusted check source, required step conclusions and test inventories separately. A receipt can exist before cleanup completes.

Define required Python tests in unconditional module-level classes with distinct, explicit test methods. Generate inputs inside methods with subtests or Hypothesis. Use native fixtures, ordinary inheritance and IsolatedAsyncioTestCase for async bodies. The required command checks direct duplicate definitions, module discovery and native case outcomes. The coverage report lists Python declarations and body changes, Node titles and collected browser cases.

Independently compare source with the protected base and the actual run. Reject conditional or generated registrations, rebinding, hidden cases and custom selection. Verify inherited cases, wrappers, fixtures and assertions in source even when names match. Map each deletion, rename, exclusion and weaker assertion to a verified successor or justified retirement. Inspect tags, validators and workflow changes.

On Linux, verify the loaded DM Sans and the monospace fallback used for wallet addresses. DejaVu Sans Mono (`fc-match monospace`) matched the Linux references in the pinned Chromium shell. Preserve the failed comparison before changing the environment.

For Fast Refresh, start or forward the loopback HTTP port of a disposable Shadow QA installation. In the example, the service at port 18767 must identify itself as `polysia-ui-qa` in `/health`. Substitute the actual QA project name and port. The dev server verifies its identity before proxying workspace reads and writes.

```sh
export POLYSIA_TEST_REVISION="$(git rev-parse HEAD)"  # the archived QA build
export POLYSIA_TEST_PROJECT=polysia-ui-qa POLYSIA_TEST_URL=http://127.0.0.1:18767
npm --prefix frontend run dev
```

Open the loopback URL printed by Vite (default port 5173). Edit a mounted component under `frontend/src/` or the shared tokens under `polysia/static/tokens.css`. Check the live page and its browser console. Rebuild and run the offline suite before accepting a visual change. The installed qualification uses the immutable production bundle. The [design system](docs/design/identity.md) owns appearance and reference captures.

## Qualify the harness

For the isolated restart and restore drill, follow the [recovery test prerequisites](tools/tests/recovery.py) on a fresh credential-free QA installation with only its database running.

After changing an architectural rule, recovery policy or engineering practice, give a new agent a neutral practical task. Supply the immutable revision, authorized environment, need and success criteria. Have it find the responsible source, execute the smallest meaningful check and explain the evidence and remaining limits. Keep the initiator's transcript, preferred implementation and expected findings out of the brief.

For high-impact changes, sample a real acceptable case and a deliberately deficient variant in a disposable checkout or intercepted browser response. Keep the expected outcome with the coordinator. Record what the evaluator detected, any missed defect and the correction. Preserve a decisive input and rerun command. If the verifier misses a material discrepancy, correct the source of the failure and rerun with a fresh context. Protect valid individual regression cases when consolidating suites.

For routing changes, verify the loaded configuration, actual role discovery/dispatch, effective model/effort, independent review and applicable fallback on the installed client before adoption. Use the smallest representative real tasks and existing qualification records; combine valid proof rather than create a separate benchmark project. Record accepted outcome, scope, effective settings, corrections, elapsed time and available consumption, including review/rework. Compare materially comparable evidence before claiming equal quality or savings; if a comparison is unavailable, state that limit. Correct or reconsider a route when quality or total effort regresses, preserving approved model/effort constraints and all existing gates.

## Resume

Read [project state](docs/project-state.md), the relevant [acceptance rows](docs/acceptance.md) and the active work packet. Check Git status and revision, the running environment and outstanding obligations. Resume only an owner-authorized active mission. At a stop, wait for the owner to assign the next action. If an owner decision is needed, identify the concrete boundary and continue independent work. Record status at handoff with the next actionable step and redacted evidence.

For changed capabilities or host setup, consult the [capability manifest](docs/capabilities.md) and [qualified runtime](docs/technical-baseline.md). Public research normally needs no credential. Additional private access, paid services or funded operations require their applicable scope. Never paste secrets into a session or repository.
