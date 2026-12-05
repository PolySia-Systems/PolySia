# Execution and handoff

The [current state](docs/project-state.md) identifies the working revision, installed release, Helsinki access route and outstanding obligations. The [operator guide](README.md#run-the-development-release) gives setup, startup and diagnostics. For host loss or an interrupted release, use the [recovery guide](docs/recovery.md). Use an isolated fixture database for qualification. The designated Helsinki test data is disposable. Verify the host, reprovisioning access and ownership before reconstruction, coordinate active writers and protect unrelated resources and external obligations.

## Assign work

The coordinator sets the outcome, acceptance criteria, base revision, allowed environment and stop condition. Use the repository's [executor](.codex/agents/polysia-executor.toml) for core implementation and [reviewer](.codex/agents/polysia-reviewer.toml) for independent review. Use GPT-6.2 Astra xhigh for coordination, high for the executor and xhigh for the reviewer. Use Max for an identified consequential coordination decision when it adds value. If the role dispatcher is unavailable, give the same brief, revision and model settings to separate fresh sessions.

Use a suitable built-in agent for bounded support such as cleanup, dependency tracing, reference removal, repository hygiene or evidence collection. The [project config](.codex/config.toml) defaults these agents to GPT-6.2 Sol xhigh. If the client omits the project defaults, select `gpt-6.2-sol` and `xhigh` explicitly when supported. Record effective settings and material deviations.

Split work into independent packets and run them in parallel within the current harness capacity when file and resource ownership are distinct. A worktree or model role does not isolate privileges, provider quota or trading accounts. Give review its own namespace with no application signing credentials and enforced read-only permissions where available. Record actual isolation.

**Executor brief.** Work in the assigned checkout. Show the prior user-visible behavior and due criteria. Compare the smallest credible reuse with the alternative, make the bounded change and run it through its normal entry point. Commit the candidate and return the exact revision, environment, commands, observations, known limitations and remaining work. For a replacement, verify the required outcome, remove obsolete consumers and reconstruct disposable state. Qualify affected product recovery with fixtures. Never change scope to obtain a pass.

**Reviewer brief.** Use a fresh context. From the given candidate, base, requirements and raw artifacts, determine what the user can do and what can fail. Rerun a decisive case and inspect its effects. Examine independent opportunities, omissions and assumptions. For UI, use realistic data and the installed build, with narrow and desktop views. Record the result, gaps, permission limits and revision. Leave implementation and acceptance requirements to their owners.

Use two bounded correction rounds by default. Change method or record new evidence and budget for an extension. Stop routine polish when it no longer improves the outcome. On any consequential foundation change, obtain acknowledgment of the owning revision before affected work continues.

In `tests/browser`, Playwright discovers all `*.spec.js`. The required Repository check runs `npm test -- --grep-invert @public-provider` after seeding its isolated database. Only cases that need current public provider data use the `@public-provider` tag. For either suite, set `POLYSIA_TEST_URL` to the candidate in a disposable nontrading namespace. Run the tagged suite there with `npm test -- --grep @public-provider`. These browser journeys can create or remove bookmarks, drafts and Shadow runs. The runner checks the application identity before running tests. It recognizes `polysia-ci` and projects with a separate `qa` name segment. For another disposable project, set `POLYSIA_TEST_PROJECT` to its exact name. The owner and generated recovery installations are always rejected. With no application or network available, `npm run test:offline` exercises the self-contained Explore fixture using local assets and an intercepted origin.

## Qualify the harness

After changing an architectural rule, recovery policy or engineering practice, give a new agent a neutral practical task. Supply the immutable revision, authorized environment, need and success criteria. Have it find the responsible source, execute the smallest meaningful check and explain the evidence and remaining limits. Keep the initiator's transcript, preferred implementation and expected findings out of the brief.

For high-impact changes, sample a real acceptable case and a deliberately deficient variant in a disposable checkout or intercepted browser response. Keep the expected outcome with the coordinator. Record what the evaluator detected, any missed defect and the correction. Preserve a decisive input and rerun command. If the verifier misses a material discrepancy, correct the source of the failure and rerun with a fresh context. Protect valid individual regression cases when consolidating suites.

## Resume

Read [project state](docs/project-state.md), the relevant [acceptance rows](docs/acceptance.md) and the active work packet. Check Git status and revision, the running environment and outstanding obligations. Resume only an owner-authorized active mission. At a stop, wait for the owner to assign the next action. If an owner decision is needed, identify the concrete boundary and continue independent work. Record status at handoff with the next actionable step and redacted evidence.

For changed capabilities or host setup, consult the [capability manifest](docs/capabilities.md) and [qualified runtime](docs/technical-baseline.md). Public research normally needs no credential. Additional private access, paid services or funded operations require their applicable scope. Never paste secrets into a session or repository.
