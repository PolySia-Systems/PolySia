# PolySia — Execution Setup

**Version:** 2.0 — Greenfield Final  
**Prepared:** 2026-12-02  
**Status:** Preparation guide. No remote access, installation, skill activation or product test has been performed by preparing it.

## 1. The intended arrangement

Use one new Git repository and one selected Linux development host. Run the
checkout, application, dependencies and fresh test database on that host.
Operate it through the available Codex remote-project or SSH/CLI route; verify
the actual client and its access at M0. The laptop is the control surface. [O1]

Use the main agent session as **coordinator**, an assigned **executor** for
implementation, and a fresh **reviewer** for consequential proposed choices and delivery candidates.
The repository carries their shared project state; no custom orchestrator is needed.

This package is a planning baseline. Application install/run/test/build
commands do not exist yet. M0 creates and verifies the smallest useful command
surface, then documents the actual commands in `README.md` and `AGENTS.md`.

## 2. What the owner prepares

| Needed now | What to provide or establish |
| --- | --- |
| New repository | A private or appropriately access-controlled Git remote, a fresh checkout, and the intended write/integration access. Place this package at its root, including its project configuration. |
| Selected execution target | SSH host/alias, operating-system user and absolute project folder. Use a normal development identity with the installation privileges actually authorized for that host. |
| Working access | Verify SSH and repository authentication through the supported client. Use existing authenticated access when suitable; a new API key is not inherently required. |
| Agent environment | Install/authenticate the selected Codex client on the machine that runs it, following its official setup. Record the actual version and project trust/settings. |
| Observation route | Make the installed development app reachable to the agent's browser/test tools and to the owner, through an authorized local/SSH-forwarded or protected remote route. SSH alone does not prove browser access. |
| Operating scope | Identify the disposable development resources, authorized routine installation/configuration, any resource allowance, and owner-only restrictions. Missing later financial permissions do not block public-data work. |

Give the coordinator the following **nonsecret** information. Unknown details
that it can inspect or resolve within existing access need not delay starting.

```text
Repository / intended integration branch: ...
SSH target and development user: ...
Absolute project folder: ...
Authorized installation/configuration scope: ...
Owner/browser access route, if already available: ...
Material resource/cost restrictions: ...
```

Do not paste passwords, private keys or tokens into this template or chat.
Start with fresh project resources and a separate nontrading development database.
A clean repository can still inherit global instructions, plugins or hooks:
inventory relevant effective guidance; do not erase unrelated global settings.

## 3. Host, versions and credentials

**Initial host candidate:** a supported Linux server; Ubuntu 24.04 is a practical
candidate for the documented Nautilus platform floor. Verify its actual
architecture, libc, wheel availability and required resources at M0. It is not
a claim that this host or every dependency has been tested. [N1]

Use standard **CPython 3.14**, **PostgreSQL 18** and **NautilusTrader V2**.
Resolve the newest suitable released V2 artifact and compatible maintenance
versions, then pin them. Follow `docs/technical-baseline.md`; a default package
resolver result must not silently install V1. Keep application Python isolated
from system Python. The executor performs authorized routine preparation.

The owner does not need to install every framework, skill or plugin first.
At each milestone, the executor uses `docs/capabilities.md` to choose only the
needed capabilities, inspect their source/hooks, pin them where supported,
install within scope, and prove discovery plus a representative operation.
Use an existing compatible capability before adding another overlapping tool.

Public discovery needs no trading signer. M0 uses controlled simulation and bounded public requests. Later requirements are separate:

For the early M0/M1 account-route feasibility check, obtain the intended wallet
type/connection route as nonsecret facts when it could change architecture.
If unknown, record the open choice and continue independent work. Actual grants
and credential provision wait until the corresponding authorized M3 operation.

| Later or optional item | Needed only when |
| --- | --- |
| Domain / Cloudflare / public deployment | The selected owner-access or deployment route needs it. A domain purchase is not a foundation prerequisite. |
| Goldsky or another paid data provider | A demonstrated gap justifies it and its consumption allowance exists. |
| Wallet/session/CLOB credentials | The intended account integration needs the specific credential and supported authorization route. |
| Funded trading account and numeric limits | M4 is explicitly authorized through the permitted executor after its engineering and release gates. |
| Server-provider API token | An authorized provisioning/snapshot operation needs it; existing SSH access does not. |

Use protected runtime secret storage outside Git; a protected environment file
outside the checkout is a candidate for a small installation.
The actual service must load it explicitly. `polysia.env.example` defines names
and intent, not working credentials or automatic SDK mapping. Pass only needed
secrets to their legitimate process. Review/test processes receive no signers.

Git stores intent, code, lockfiles, commands, decisions and redacted evidence.
The operational database stores durable application/financial state; protected
storage stores secrets. Record recovery instructions and references in Git.
Never confuse a host snapshot with reversal of external orders or authorizations.

## 4. Start the roles in the actual client

The package supplies `.codex/config.toml` and the role files
`.codex/agents/polysia-executor.toml` and `.codex/agents/polysia-reviewer.toml`.
Their names are `polysia_executor` and `polysia_reviewer`; model and effort are
unset. Record effective values resolved from spawn settings, agent defaults
and the parent under the actual client. Start with a strong available model
and evaluate accepted progress and correction cost. [O2, O3]

At M0, validate configuration against the installed client's current schema,
project trust and available delegation controls; confirm the roles actually
load and can execute their assigned work. Ask explicitly for delegation.
Role selection does not prove a fresh context. Launch review without the
executor transcript/full-history fork where supported; otherwise use a fresh
separate session. Supply task, acceptance IDs, revisions and raw artifacts,
without an expected verdict or the executor's persuasive rationale.

**Fallback:** use separate coordinator/executor and fresh reviewer sessions.
Give the reviewer the same recorded base/candidate revision, requirements and
raw evidence. Use a separate worktree and isolated test database/ports where
needed. Avoid concurrent writes to shared locks, migrations or deployment files.
The reviewer returns its report; the coordinator records it faithfully.

At M0, exercise one real delegation, review, correction when necessary, and
handoff. Include a small representative deficient-result check under Master
Plan §11; do not give the reviewer its expected verdict. Also change one
harmless task instruction through the repository and confirm the affected
executor acknowledges the accepted revision at a safe checkpoint. Record
the observed limits: one probe is not proof of universal review reliability.
Use supported agent messaging/result delivery where available. Shared files
alone do not notify another running session; if the client cannot support
automatic delivery, report the limitation and use the explicit session handoff.

Role instructions do not enforce a separate sandbox. Neither a worktree nor a
fresh session isolates provider accounts, quotas or signing authority. Use
enforced read-only boundaries where available, no signing credentials, and
explicitly record remaining permission limitations. Review reruns can create
test outputs in isolated resources; they must not modify the implementation.

## 5. Copy this first instruction to the coordinator

Supply the nonsecret target details above, open the fresh project, then send:

```text
Act as PolySia coordinator for this new Greenfield repository.
Read root AGENTS.md, docs/project-state.md, POLYSIA_MASTER_PLAN.md,
and the M0 acceptance, technical-baseline and capability records.

Confirm the actual repository, target host, effective instructions,
client/configuration, tools, authentication and browser/log access.
Within the designated development target and existing permissions,
perform routine project installation, configuration, fresh-test-database
setup and nonfinancial verification without repeated permission requests.
Group genuine owner-only blockers with the exact missing item and impact.

Explicitly delegate bounded implementation to polysia_executor and use
a fresh polysia_reviewer for independent candidate review. Verify actual
role support; use the documented separate-session fallback when needed.
Keep the repository as the project record; application acceptance starts
unverified. Initiate bounded independent review before costly foundational
commitments as well as when a consequential delivery candidate is ready.

Execute M0: verify and pin the latest suitable released Nautilus V2,
CPython 3.14 and PostgreSQL 18 set; demonstrate a synthetic approved intent
through the engine to a simulated result, installed-adapter public metadata,
database migration/restart and controlled write-failure observations,
observable commands, and one review plus safe stop/resume or cold handoff,
including adoption of an accepted task revision and the representative
deficient-result check in Master Plan section 11.
Install only reviewed capabilities needed for the current work.

When shared foundations pass, continue into M1: real Predictions discovery,
trader evidence, saved selection, saved/editable strategy draft and faithful
preview. Establish the bounded brand direction before expanding screens.
Use actual browser, persistence and accessibility evidence. Track human
feedback separately; pending feedback does not block unrelated work.

Use the plan's allowances and correction limits. Review exact candidates,
repair consequential defects and check the actual integrated tree.
If an integration is blocked, document its evidence and continue independent
work on verified foundations without declaring the blocked capability passed.
Apply the plan's evidence and independent-review rule before changing a
technical baseline or building custom infrastructure. Do not silently
substitute V1, weaken acceptance, activate funded trading or incur new
external paid usage without its scope.

At each meaningful handoff, record revision, evidence, remaining obligations,
blockers and next action. Continue until the finite milestone is evidenced
or a precise external blocker prevents the remaining work.
```

The instruction operates within actual host/platform permissions. It supplies no permission
to change an unidentified server, bypass a denial, or treat credentials as financial authority.

## 6. Independent review before commitment and at delivery

Before a costly foundational commitment, use the same reviewer to examine
the proposed choice, required outcomes, credible reuse alternatives and raw
evidence. Ask for material omitted needs and the smallest decision-changing
check. Record the reviewed proposal/repository revision and disposition;
this review does not certify an implementation that has not been built.
When evidence supports a change within existing technical authority, the
coordinator updates the owning contracts and affected work packet and confirms
executor adoption. A routine technical change is not another owner approval gate.

The executor commits a coherent candidate and records base/full candidate
hashes, affected acceptance IDs, commands, environment and raw evidence paths.
The coordinator supplies these to a fresh reviewer, using this prompt:

```text
Act as the independent PolySia reviewer. Read root AGENTS.md and the active
task's required outcomes, base revision, candidate revision and raw evidence.
Confirm that the checked-out tree is the exact candidate before reviewing.
Inspect the diff and relevant contracts; rerun decisive nonfinancial checks
in isolated resources without signers. Inspect actual rendered behavior
when a UI claim is due. Do not edit implementation or acceptance criteria.
Look for consequential omitted needs or unnecessary custom work beyond the
diff where relevant. Report an uncovered requirement as a proposed gap,
with evidence and consequence, rather than silently changing the contract.

Return ACCEPT, CHANGES_REQUIRED or BLOCKED for this exact scoped candidate.
List findings by requirement ID (or proposed gap), severity, evidence, consequence and minimum
corrective direction. Distinguish your performed checks from inspected
reports, documentary assertions and unverified assumptions. Report actual
permission/isolation limitations. Missing critical evidence cannot pass.
Return the report to the coordinator; do not merge or authorize funded use.
```

After fixes, record a new candidate and rerun/review affected claims. Bind the
result to the actual integrated tree, including conflict or squash changes.
Record procedural versus technically enforced checks honestly. An accepted
code review does not certify human usability or authorize a financial action.

## 7. Resume without conversation history

Open the same new repository and send:

```text
Resume PolySia from root AGENTS.md and docs/project-state.md.
Verify the actual revision, worktree, running processes, obligations and
current permissions. Read the active task, latest review and relevant evidence.
Preserve verified repository work and confirm the applicable accepted plan
revision before continuing affected work.
Continue the recorded next finite action with the existing cumulative allowance.
Revalidate changed facts and affected checks; do not reinstall or upgrade
everything merely because the session is new. Use independent review when due.
```

Apply the plan's defaults: a 30-minute checkpoint, a 90-minute cumulative
allowance per uncertain integration, and a method change after three repeated
same-cause failures without new evidence. `AGENTS.md` defaults to two correction
rounds before rescoping. Record justified adjustments; a new session does not
reset the allowance. These defaults grant no external paid-use budget.

A supervised application service can remain running independently of a coding
session. This does not prove that the agent loop survives laptop sleep, app
closure or SSH interruption. Test safe stop/resume in the chosen arrangement
before relying on unattended work; record limits and recover from Git state. [O4]

## 8. Sources and preparation limits

- [O1 — Codex remote connections](https://learn.chatgpt.com/docs/remote-connections)
- [O2 — Codex configuration reference](https://learn.chatgpt.com/docs/config-file/config-reference)
- [O3 — Codex subagents and custom roles](https://learn.chatgpt.com/docs/agent-configuration/subagents)
- [O4 — Long-running work](https://learn.chatgpt.com/docs/long-running-work)
- [N1 — Nautilus installation and supported platforms](https://nautilustrader.io/docs/latest/getting_started/installation/)

Recheck client-specific instructions on the selected host at M0. This is a preparation workflow; no installed configuration, runtime operation,
repository protection, access route or acceptance result is certified here.
