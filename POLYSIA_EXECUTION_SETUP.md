# Execution and handoff

The [current state](docs/project-state.md) identifies the working revision, installed release, Helsinki access route and outstanding obligations. The [operator guide](README.md#run-the-development-release) gives setup, startup and diagnostics. For host loss or an interrupted release, use the [recovery guide](docs/recovery.md). Use an isolated fixture database for qualification. The designated Helsinki test data is disposable. Verify the host, reprovisioning access and ownership before reconstruction, coordinate active writers and protect unrelated resources and external obligations.

## Assign work

The coordinator sets the outcome, acceptance criteria, base revision, allowed environment and stop condition. Select a route for each bounded work packet according to its complexity, uncertainty and consequence, rather than automatically using the strongest model. All routes preserve the same applicable product, authority, evidence and independent acceptance requirements.

| Responsibility | Model and reasoning | Route |
| --- | --- | --- |
| Routine coordination | GPT-6.2 Astra high | Default root session; ordinary dispatch, progress and handoff. |
| Consequential planning and coordination decisions | GPT-6.2 Astra xhigh | Explicitly select xhigh for the consequential decision; use Max when it adds value for an identified consequential decision. |
| Routine implementation | GPT-6.2 Sol xhigh | [Routine executor](.codex/agents/polysia-routine-executor.toml); bounded features, fixes, UI and tests within understood, settled contracts. |
| Complex or high-risk implementation | GPT-6.2 Astra high | [Core executor](.codex/agents/polysia-executor.toml); consequential architecture, protected financial/authority, security, recovery, shared schema/contracts, or uncertain cross-component work. Route here directly when the risk warrants it; do not require a failed Sol attempt. |
| Routine independent review | GPT-6.2 Astra xhigh | [Routine reviewer](.codex/agents/polysia-routine-reviewer.toml); bounded changes within settled contracts, fresh context and independent evidence. |
| Consequential review and final acceptance | GPT-6.2 Astra xhigh | [Reviewer](.codex/agents/polysia-reviewer.toml); sensitive or complex changes, consequential decisions and final delivery acceptance, fresh context and independent evidence. |
| Cleanup and evidence collection | GPT-6.2 Sol xhigh | Suitable built-in support agent; scoped hygiene, dependency/reference tracing, or evidence acquisition, not independent acceptance. |
| Deep audit | GPT-6.2 Sol xhigh | Suitable support agent for substantial investigation or analysis; use the reviewer for independent acceptance. |

The [project config](.codex/config.toml) defaults the coordinator to GPT-6.2 Astra high and built-in support agents to GPT-6.2 Sol xhigh. The named executor and reviewer roles pin their respective settings; both reviewer roles use Astra xhigh, with distinct acceptance scopes. Explicitly select Astra xhigh for consequential planning and coordination decisions in the coordinator session or an appropriately scoped fresh session when supported. Verify the effective model and effort for support work, including deep audits; select Sol xhigh explicitly if the client omits the project defaults. If the dispatcher or settings are unavailable, use a fresh session with the same brief, revision and intended settings when supported, or record the actual limitation. Do not silently route high-risk work or consequential/final acceptance to a routine role.

If routine work reveals a consequential decision, a protected boundary, or repeated no-progress attempts, return the affected scope and evidence to the coordinator. Escalate that portion to the core executor when warranted, preserving valid work and the existing cumulative allowance. If routine review exposes a consequential issue or insufficient confidence for the assigned scope, route the affected decision to the consequential/final reviewer (also Astra xhigh) in a fresh context; this is a scope and evidence escalation, not a model upgrade. Retain applicable evidence without treating the routine verdict as final acceptance. Record effective settings and material deviations. This section owns the model-routing policy; reconcile older task/plan snapshots against the current owner-approved policy at adoption, without changing their scope, authority, acceptance criteria or sequence.

Qualify routing with representative comparable tasks before claiming savings or equal quality. Record actual model/effort, task scope, observed acceptance result, corrections, elapsed time and available usage/credits; compare total effort per accepted outcome, including review and rework. Use existing qualification and handoff records, not a separate reporting system. Reconsider a route if observed quality or total effort regresses materially.

Split work into independent packets and run them in parallel within the current harness capacity when file and resource ownership are distinct. A worktree or model role does not isolate privileges, provider quota or trading accounts. Give review its own namespace with no application signing credentials and enforced read-only permissions where available. Record actual isolation.

**Executor brief (both implementation routes).** Work in the assigned checkout. Show the prior user-visible behavior and due criteria. Compare the smallest credible reuse with the alternative, make the bounded change and run it through its normal entry point. Commit the candidate and return the exact revision, environment, commands, observations, known limitations and remaining work. For a replacement, verify the required outcome, remove obsolete consumers and reconstruct disposable state. Qualify affected product recovery with fixtures. Never change scope to obtain a pass.

**Reviewer brief (both review routes).** Use a fresh context. From the given candidate, base, requirements and raw artifacts, determine what the user can do and what can fail. Rerun a decisive case and inspect its effects. Examine independent opportunities, omissions and assumptions. For UI, use realistic data and the installed build, with narrow and desktop views. Record the result, gaps, permission limits and revision. Leave implementation and acceptance requirements to their owners.

Use two bounded correction rounds by default. Change method or record new evidence and budget for an extension. Stop routine polish when it no longer improves the outcome. On any consequential foundation change, obtain acknowledgment of the owning revision before affected work continues.

In `tests/browser`, Playwright discovers all `*.spec.js`. The required Repository check runs `npm test -- --grep-invert @public-provider` after seeding its isolated database. Only cases that need current public provider data use the `@public-provider` tag. For either suite, set `POLYSIA_TEST_URL` to the candidate in a disposable nontrading namespace. Run the tagged suite there with `npm test -- --grep @public-provider`. These browser journeys can create or remove bookmarks, drafts and Shadow runs. The runner checks the application identity before running tests. It recognizes `polysia-ci` and projects with a separate `qa` name segment. For another disposable project, set `POLYSIA_TEST_PROJECT` to its exact name. The owner and generated recovery installations are always rejected. For offline UI checks, first build the candidate with the locked dependencies in `frontend/`, then run `npm run test:offline` in `tests/browser/`. Playwright renders the production bundle at an intercepted local origin using controlled research responses. Live development and rendering guidance belongs with the [design system](docs/design/identity.md).

## Edit and test the workspace

From the repository root, use the Node and npm versions in `frontend/package.json`. These commands build the generated validators and production bundle and exercise the offline research fixture.

```sh
npm --prefix frontend ci --ignore-scripts
npm --prefix frontend run lint:hooks
npm --prefix frontend run build
npm --prefix tests/browser ci --ignore-scripts
(cd tests/browser && npx --no-install playwright install chromium --only-shell)
npm --prefix tests/browser run test:offline
```

For Fast Refresh, start or forward the loopback HTTP port of a disposable Shadow QA installation. In the example, the service at port 18767 must identify itself as `polysia-ui-qa` in `/health`. Substitute the actual QA project name and port. The dev server verifies its identity before proxying workspace reads and writes.

```sh
POLYSIA_TEST_PROJECT=polysia-ui-qa POLYSIA_TEST_URL=http://127.0.0.1:18767 npm --prefix frontend run dev
```

Open the loopback URL printed by Vite (default port 5173). Edit a mounted component under `frontend/src/` or the shared tokens under `polysia/static/tokens.css`. Check the live page and its browser console. Rebuild and run the offline suite before accepting a visual change. The installed qualification uses the immutable production bundle. The [design system](docs/design/identity.md) owns appearance and reference captures.

## Qualify the harness

After changing an architectural rule, recovery policy or engineering practice, give a new agent a neutral practical task. Supply the immutable revision, authorized environment, need and success criteria. Have it find the responsible source, execute the smallest meaningful check and explain the evidence and remaining limits. Keep the initiator's transcript, preferred implementation and expected findings out of the brief.

For high-impact changes, sample a real acceptable case and a deliberately deficient variant in a disposable checkout or intercepted browser response. Keep the expected outcome with the coordinator. Record what the evaluator detected, any missed defect and the correction. Preserve a decisive input and rerun command. If the verifier misses a material discrepancy, correct the source of the failure and rerun with a fresh context. Protect valid individual regression cases when consolidating suites.

## Resume

Read [project state](docs/project-state.md), the relevant [acceptance rows](docs/acceptance.md) and the active work packet. Check Git status and revision, the running environment and outstanding obligations. Resume only an owner-authorized active mission. At a stop, wait for the owner to assign the next action. If an owner decision is needed, identify the concrete boundary and continue independent work. Record status at handoff with the next actionable step and redacted evidence.

For changed capabilities or host setup, consult the [capability manifest](docs/capabilities.md) and [qualified runtime](docs/technical-baseline.md). Public research normally needs no credential. Additional private access, paid services or funded operations require their applicable scope. Never paste secrets into a session or repository.
