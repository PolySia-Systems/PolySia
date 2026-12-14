# PolySia

Research Polymarket traders, save drafts and simulate Predictions strategies in a self-hosted [NautilusTrader V2 workspace](docs/acceptance.md). Browse Predictions, Combos and Perps standings, monitor public wallets or run Independent Shadow, Shared Forward and Recorded Replay. Funded trading is disabled.

For a simple Persian owner guide, read [START_HERE_FA.md](START_HERE_FA.md).

## Quick Install

Use a fresh project with unused volumes and loopback ports for PostgreSQL 19. Keep existing PostgreSQL 18 installations on their matching release. Follow [recovery and update boundaries](docs/recovery.md) before touching a populated workspace.

Open the trusted `git archive` export of the qualified commit on Linux x86_64. The host needs Python 3.10+, Docker Engine with Compose and operator access to the daemon.

```sh
python3 tools/ops.py install
```

On first interactive use, Quick Install downloads up to 1.7 MB of locked PyPI wheels into the operator’s private cache. Host Python runs the verified Rich display directly after a hash check. Installation continues in plain text if the display is unavailable.

Quick Install builds the locked runtime, initializes PostgreSQL, provisions Grafana, starts both application services and checks them for release identity and Shadow readiness. It reports monitoring failures separately and prints the readiness endpoint and Grafana port. The default monitoring port is the workspace port plus one. Override it with `POLYSIA_MONITOR_PORT`.

[Connect from the laptop](#run-the-development-release). After interruption, repeat Quick Install with the same directory, project and port. For an existing release follow [staged update and recovery](docs/recovery.md).

## Start

1. Open a local checkout of this repository on the development laptop.
2. Read the current task and evidence in [project state](docs/project-state.md).
3. Develop locally and validate the identified revision on the authorized Helsinki host.

Discovery opens at the installed root. Search public wallets, inspect standings and save research. Library keeps original evidence, private notes and defaults. Compare up to three Predictions wallets, assess a simulated budget and preview a draft in Builder. Saving an inactive draft requires a saved wallet and starts no run. If interrupted, keep the tab open and verify the exact record before retrying. [Scope](docs/project-state.md#current-source-and-continuation) · [API](docs/architecture.md#workspace-api-contracts)

## Preview Discovery

From the repository root on Linux x86_64 use Node 26.15.0, npm 12.2.3 and the locked Python environment for both export and preview. After changing API definitions, regenerate with `python3 -m polysia.api.export` before the check.

```sh
uv sync --locked --no-dev --no-build
. .venv/bin/activate
python3 -m polysia.api.export --check
cd frontend
npm ci --ignore-scripts --no-fund --no-audit
npm ci --prefix generator --ignore-scripts --no-fund --no-audit
npm run build
npm run verify-contracts
npm run lint
npm run architecture
node node_modules/@playwright/test/cli.js install chromium --only-shell
npm test
cd ..
python3 -B -m tests.discovery_preview
```

Open [Discovery](http://127.0.0.1:18785/) on a separate loopback port. This preview uses synthetic rankings and initial settings without a database, credentials or provider. Pass `--assets PATH` for extracted `/app/polysia/ui` assets. The browser suite tests controlled responses and alternate compositions.

CI also runs the [installed journey](frontend/tests/installed.spec.ts) with a controlled provider and [independent PostgreSQL checks](docs/acceptance.md#research-to-draft). Only run this mutating test on a verified fresh disposable nontrading installation.

## Run the development release

Use the [Quick Install prerequisites](#quick-install). Docker builds the [locked runtime](docs/technical-baseline.md). PostgreSQL uses a local Unix socket. HTTP listens on host loopback.

```sh
python3 tools/ops.py setup
python3 tools/ops.py start
python3 tools/ops.py status --json
```

Quick Install, setup, start, stop, status and monitoring use the verified display on unprivileged interactive terminals. Set `NO_COLOR=1` for plain output. The privileged updater has its own plain display. Backup and restore send progress to stderr and JSON receipts to stdout.

Start checks workspace identity and Shadow protection after readiness. Use `python3 tools/ops.py status` for a summary. After an interruption or lost receipt, inspect the named project from the same release directory before retrying.

On Windows, run `.\tools\connect.ps1 -Server YOUR_HELSINKI_ALIAS` in PowerShell to keep the owner SSH tunnel connected. Leave that terminal open and use Ctrl+C to disconnect. The launcher retries transient disconnects and checks an existing local workspace. For a single SSH session, forward port 18765 with `ssh -NT -L 127.0.0.1:18765:127.0.0.1:18765 YOUR_HELSINKI_ALIAS`. Read [local readiness and release identity](http://127.0.0.1:18765/health). Run `python3 tools/ops.py stop` on the host to stop services and retain data. For diagnosis, use `docker compose ps`, `docker compose logs --tail 60 app` and `python3 tools/ops.py --help` in the same checkout.

Public wallets are separate from linked accounts and simulated cash. Authorized operators can run `python tools/import_watch.py` over the owner tunnel. It distinguishes an existing bookmark, a confirmed creation and a match on readback. An unconfirmed write is never repeated automatically. [Check identity before retrying](docs/architecture.md#workspace-api-contracts) · [Authority](docs/architecture.md#public-wallets-and-account-authority)

Read the installed engine, SDK, database schema and revision with `python3 tools/ops.py status --json` or `GET /health`. Release archives embed the source revision. Direct working-copy builds report an unversioned build. [Verify running revisions and image IDs](docs/project-state.md#foundation-v25-release)

Independent Shadow, Shared Forward and Recorded Replay keep attributable observations, recorded source coverage, saved draft revisions and UTC journal evidence. Inspect or export through the documented API or the [Shadow operator commands](#shadow-operator-commands). A simulation pause preserves outstanding obligations. UTC period exports retain their journal ceiling and export time. An inconsistent financial receipt can leave a balance unavailable.

## Shadow operator commands

Use the installed application image through the host CLI. These commands emit JSON. A public run requires a saved draft UUID and its current revision. Activating a draft starts with public observation off.

```sh
python3 tools/ops.py shadow --help
python3 tools/ops.py shadow activate "$DRAFT" "$REVISION"
python3 tools/ops.py shadow status "$RUN"
# Set CONTROL_VERSION to the control_version just reviewed in status.
python3 tools/ops.py shadow pause "$RUN" --version "$CONTROL_VERSION"
python3 tools/ops.py shadow recover "$RUN"
python3 tools/ops.py shadow export "$RUN"
```

Use a disposable project for this synthetic recorded tape. An independent replay accepts either supported policy and a bounded JSON batch. For the later-sale policy, supply the condition and outcome identity on each trade and matching terminal evidence. The included sample uses two-sided quotes and holds through resolution.

```sh
python3 tools/ops.py shadow start-replay --leader 0x1111111111111111111111111111111111111111 --budget 20 --entry 10 --policy hold_to_resolution --start-ms 1800000000000
python3 tools/ops.py shadow replay "$RUN" < tests/fixtures/shadow-cycle.json
python3 tools/ops.py shadow export "$RUN"
```

A two-strategy shared replay uses a new account UUID and the current saved revisions. Match the leaders in the tape to those drafts.

```sh
python3 tools/ops.py shadow joint start "$ACCOUNT" --draft "$DRAFT_A" "$REV_A" --draft "$DRAFT_B" "$REV_B" --cash 20.00 --start-ms 1800000000000 < tape.json
python3 tools/ops.py shadow joint export "$ACCOUNT"
# Use the version from the latest reviewed export for each command.
python3 tools/ops.py shadow joint step "$ACCOUNT" --version "$ACCOUNT_VERSION"
python3 tools/ops.py shadow joint export "$ACCOUNT"
python3 tools/ops.py shadow joint run "$ACCOUNT" --version "$NEXT_ACCOUNT_VERSION"
python3 tools/ops.py shadow joint export "$ACCOUNT" --from 2027-01-15 --through 2027-01-16
```

`step` records a decision or settles a pending simulated match. After interruption, inspect the reservation with `export` before advancing. Repeating the same creation request with the same account UUID retrieves the frozen account; changing the inputs requires a new UUID. For a held restored account, inspect it before using `shadow joint release "$ACCOUNT" --version "$ACCOUNT_VERSION"`. [Replay input and journal semantics](docs/architecture.md#shadow-execution-and-reporting)

## Download and recover a workspace backup

Use `python3 tools/maintenance.py backup /private/owner-backups/workspace.sql` from the trusted installation with its source database running and release image built. Keep the receipt and archive in owner-controlled storage outside the host. The private loopback API also streams an archive through authorized `POST /operations/backup` with an empty body and a matching Origin. Verify the byte count and SHA-256 from the response. The unencrypted SQL contains private workspace settings, selections, watchlists, drafts and simulated financial history.

For recovery, use `python3 tools/maintenance.py restore /private/owner-backups/workspace.sql --sha256 "$RECEIPT"` with the owner-held archive and digest. The operator command creates a new database-only project and returns its name. Inspect retained obligations before starting the restored workspace. [Backup scope and recovery](docs/recovery.md#restore-into-an-independent-installation)

## Where each fact belongs

| File | Purpose |
| --- | --- |
| [POLYSIA_MASTER_PLAN.md](POLYSIA_MASTER_PLAN.md) | Product scope, selected baselines, milestone dependencies and acceptance contracts |
| [AGENTS.md](AGENTS.md) | Execution, authority and repository entry rules |
| [POLYSIA_EXECUTION_SETUP.md](POLYSIA_EXECUTION_SETUP.md) | Routing, scheduling, isolated execution, role briefs, cold handoff and recovery |
| [docs/project-state.md](docs/project-state.md) | Current mission, installed target and open gates |
| [docs/acceptance.md](docs/acceptance.md) | Requirement IDs and scoped evidence status |
| [docs/technical-baseline.md](docs/technical-baseline.md) | Qualified runtime, compatibility and source limitations |
| [docs/capabilities.md](docs/capabilities.md) | Optional capability discovery and source catalog |
| [.codex/config.toml](.codex/config.toml) | Project model preferences and support-agent routing |
| [.codex/agents/polysia-routine-executor.toml](.codex/agents/polysia-routine-executor.toml) | Routine executor role |
| [.codex/agents/polysia-executor.toml](.codex/agents/polysia-executor.toml) | Complex/core executor role |
| [.codex/agents/polysia-reviewer.toml](.codex/agents/polysia-reviewer.toml) | Independent reviewer for all due scopes; instructions alone are not a security sandbox |

Install only reviewed, pinned skills needed for the stage. Third-party bodies are excluded. Use the supported route and record verified versions with the assignment. Repository skills normally live in `.agents/skills/`.

## Delivery order

The [Master Plan](POLYSIA_MASTER_PLAN.md#10-delivery-sequence-and-engineering-harness) owns the dependency order and acceptance scope. Start from the owner-authorized assignment in [project state](docs/project-state.md).

## Project truth and operating state

Keep reproducible source and essential evidence in Git. Use protected operational stores and documented recovery for secrets, financial records and external commitments.

Runtime artifacts are pinned in the Docker and package lockfiles. Verify changes against the [technical baseline](docs/technical-baseline.md) and the installed build. Public discovery needs no trading key. Funded authority and paid provider use are never implied by this package.
