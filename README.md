# PolySia — Greenfield Final execution baseline

PolySia is a planned self-hosted Polymarket discovery and copy-trading product. This repository starter defines a new implementation, with **NautilusTrader V2, standard CPython 3.14 and PostgreSQL 18** as its initial technical baseline.

**Current status:** planning and execution instructions only. No application, target-host setup, installed skills, runtime compatibility, trading permission or product acceptance is established by these files. All application evidence starts unverified.

For a simple Persian owner guide, read [START_HERE_FA.md](START_HERE_FA.md).

## Start

1. Put the complete contents of this package, including `.codex/` and `.gitignore`, at the root of the new repository.
2. Select the fresh execution host/project and establish the normal protected Git/agent access. Use [Execution Setup](POLYSIA_EXECUTION_SETUP.md) for the minimal owner preparation.
3. Open a fresh coordinator session in that repository and use the startup prompt in the setup guide. The coordinator performs M0, then continues to M1 when the required foundations pass.

**Application commands are not implemented yet.** M0 must create, execute and document the authoritative setup/run/check/build/diagnostic commands here. The `.codex` files are starting configuration; verify their support and actual loading in the selected client.

## Where each fact belongs

| File | Purpose |
| --- | --- |
| [POLYSIA_MASTER_PLAN.md](POLYSIA_MASTER_PLAN.md) | Product scope, selected baselines, milestone dependencies and acceptance contracts |
| [AGENTS.md](AGENTS.md) | Short execution rules, roles, skill triggers and evidence loop |
| [POLYSIA_EXECUTION_SETUP.md](POLYSIA_EXECUTION_SETUP.md) | Owner preparation, actual-host readiness, coordinator/reviewer/resume prompts |
| [polysia.env.example](polysia.env.example) | Blank proposed configuration/credential aliases and safe mode defaults |
| [docs/project-state.md](docs/project-state.md) | Active task, actual target/revision, decisions, dependencies and next action |
| [docs/acceptance.md](docs/acceptance.md) | Requirement IDs and scoped evidence status |
| [docs/technical-baseline.md](docs/technical-baseline.md) | Dated official release findings and the small M0 integration proof |
| [docs/capabilities.md](docs/capabilities.md) | Task-specific skill/tool choices, provenance and installation proof |
| [.codex/config.toml](.codex/config.toml) | Small project-level agent-concurrency configuration, no permission/model override |
| [.codex/agents/polysia-executor.toml](.codex/agents/polysia-executor.toml) | Executor role definition |
| [.codex/agents/polysia-reviewer.toml](.codex/agents/polysia-reviewer.toml) | Reviewer role definition; instructions alone are not a security sandbox |

Third-party skill bodies are not included. Install reviewed, pinned, stage-relevant skills through the supported route; repo-local skill assets normally belong in `.agents/skills/`. Create the capability lock manifest when actual installation occurs. Do not install a whole overlapping ecosystem just to complete a checklist.

## Delivery order

| Milestone | Visible outcome |
| --- | --- |
| M0 | Proven small foundation: exact runtime/engine/database combination and usable engineering feedback/handoff loop |
| M1 | Real discovery → trader inspection → saved selection → saved/editable strategy draft and faithful preview |
| M2 | One complete realistic Shadow copy cycle, controls and recovery |
| M3 | Intended existing-account connection and authorization lifecycle; may progress alongside M2 |
| M4 | Separately authorized bounded funded proof, only after applicable gates |
| M5 | Remaining intended discovery/account/parallel-run and maintenance coverage |

M1 is a useful increment, not a redefinition of full completion. An unavailable live qualification need not block independent M5 work. Read the Master Plan for the actual dependencies and evidence.

## Project truth and operating state

Git records everything needed to understand, reproduce, evaluate and continue engineering work. Runtime financial data and secrets remain in durable operational/protected stores with documented recovery. A Git checkout is not a wallet ledger or a backup of external financial activity.

Version snapshots are documentary observations dated 2026-12-02. Resolve current suitable releases at setup, then pin them; a new session does not automatically upgrade the stack. Public discovery needs no trading key. Funded authority and paid provider use are never implied by this package.

## Evidence status

Dated source observations and their limits are recorded in the technical-baseline and capability documents. Application installation, target-host compatibility, plugin loading, database behavior, engine integration, usability and financial outcomes remain unverified until the corresponding work produces evidence.

Update this entry point with verified commands and capability information as implementation progresses. Keep each claim tied to its supported scope, and retain explicit unverified or unsupported outcomes.
