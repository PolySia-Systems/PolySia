# PolySia

Research Polymarket traders, save drafts and simulate Predictions strategies in a self-hosted [NautilusTrader V2 workspace](docs/acceptance.md). Browse Predictions, Combos and Perps standings, monitor public wallets or run Independent Shadow, Shared Forward and Recorded Replay. Funded trading is disabled.

**Current source.** Fresh development workspaces use schema 12 on PostgreSQL 19 for reviewed strategies and isolated execution records. Account reads shipped on schema 8. Block 04 uses schema 7. [PR #59](https://github.com/PolySia-Systems/PolySia/pull/59) uses schema 6. Keep existing workspaces on matching tools. This branch cannot update protected data in place. [Helsinki](docs/project-state.md#current-source-and-continuation) retains the accepted read-only increment with Live disabled. Check the running revision before choosing commands or recovery tools.

| Goal | Start here |
| --- | --- |
| Open an existing workspace | [Connect and verify](#connect-and-verify) |
| Install a qualified release on a fresh host | [Quick Install](#quick-install) |
| Build the SDK or try Discovery without credentials | [Local preview](#preview-discovery) |
| Inspect or resume simulated activity | [Shadow commands](#shadow-operator-commands) |
| Restore data or handle a failed update | [Match the release first](docs/recovery.md#match-the-release-before-recovery) |
| Check delivery status | [Current assignment](docs/project-state.md) · [Acceptance evidence](docs/acceptance.md#backend-and-api) |

## Connect and verify

For the default owner installation, run this from the laptop checkout in PowerShell. Use your configured SSH alias.

```powershell
.\tools\connect.ps1 -Server Hetzner-Finland-Helsinki-01
```

Leave the terminal open. The launcher forwards the workspace on port 18765 and monitoring on 18766, checks for an existing workspace and retries transient disconnects. Press Ctrl+C to disconnect. For a single workspace-only session use `ssh -NT -L 127.0.0.1:18765:127.0.0.1:18765 YOUR_HELSINKI_ALIAS`.

1. Open [health](http://127.0.0.1:18765/health). Check the expected project and release, readiness, Shadow mode and disabled Live. [Compare both service images](docs/project-state.md#foundation-v25-release) on the host if the identity is uncertain.
2. On releases with Discovery, open the [workspace](http://127.0.0.1:18765/). Inspect standings or search for a public wallet. Library keeps original evidence and private notes. Settings owns defaults. Wallets tracks public trading addresses. Builder opens saved drafts and linked Independent simulations. Forward & Replay keeps two members on one simulated budget. Open [Operations](http://127.0.0.1:18765/?tool=operations) for service, reader, server restriction and recovery status.
3. Compare up to three Predictions wallets, assess a simulated budget and preview a draft in Builder. Saving an inactive draft requires a saved wallet and starts no run. If interrupted, keep the tab open and verify the exact record before retrying.

Use the [private API](docs/architecture.md#workspace-api-contracts) or [operator commands](#shadow-operator-commands) for simulation. Public research requires no trading credentials. Private account access and funded trading require separate authorization.

## Account and public read decisions

Open Wallets for public research. Connect account explains the current permission gap. The shipped service does not initiate private consent. Only the isolated test peer offers simulated reading. Check the trading wallet and signer separately. A pause hides private readings. Revocation does not settle commitments.

Open Operations → Public reads for the installation's discretionary request ceiling and its limiting reason. Advanced read limits shows Auto, range, units, recent changes and the next admission. To edit, use the displayed command for **your own tab** on the verified host. The public fingerprint grants no access on its own. Authorization replaces any older tab and lasts five minutes. Close early with `python3 tools/ops.py reads close`. No trading, updater or private account rights are granted.

From the installed directory, with its project and port selected, use the same controls without the browser. Review both values, installation lifetime and expected revision. Substitute the reviewed identifiers and revision below. Omission preserves a value. Reset only the named override by specifying `auto`. Use a new preview to revert. Inspect the reference after an interruption before considering another change.

```sh
python3 tools/ops.py reads inspect --json
python3 tools/ops.py reads preview --budget 8 --json
python3 tools/ops.py reads apply --budget 8 --lifetime "$LIFETIME" --revision "$REVISION" --reference "$REFERENCE" --json
python3 tools/ops.py reads preview --budget auto --json
python3 tools/ops.py reads reset --budget auto --lifetime "$LIFETIME" --revision "$REVISION" --reference "$REFERENCE" --json
```

A saved change affects the next admission. Outstanding requests drain and spent units remain charged. Check adoption before relying on a higher limit. [Read boundaries](docs/architecture.md#decision-rights) · [Held recovery](docs/recovery.md)

## Quick Install

Use a fresh project with unused volumes and loopback ports for PostgreSQL 19. Keep existing PostgreSQL 18 installations on their matching release. Follow [recovery and update boundaries](docs/recovery.md) before touching a populated workspace.

Open the trusted `git archive` export of the qualified commit on Linux x86_64. The host needs Python 3.10+, Docker Engine with Compose and operator access to the daemon.

```sh
python3 tools/ops.py install
```

On first interactive use, Quick Install downloads up to 1.7 MB of locked PyPI wheels into the operator’s private cache. Host Python runs the verified Rich display directly after a hash check. Installation continues in plain text if the display is unavailable.

Quick Install builds the locked runtime, initializes PostgreSQL, provisions Grafana, starts both application services and checks them for release identity and Shadow readiness. It reports monitoring failures separately and prints the readiness endpoint and Grafana port. The default monitoring port is the workspace port plus one. Override it with `POLYSIA_MONITOR_PORT`.

[Connect from the laptop](#connect-and-verify). After interruption, repeat Quick Install with the same directory, project and port. For an existing release follow [staged update and recovery](docs/recovery.md).

## Preview Discovery

During an explicitly delegated **isolated exercise** use Wallets → Operator recovery for the nonsecret target. On the verified host run `python3 tools/ops.py execution inspect --target TARGET --operation ORIGINAL --json`. A missing receipt leaves the outcome unknown. Check the original control before intervening. With host intervention rights, use `python3 tools/ops.py execution pause --target TARGET --lifetime INSTALLATION --revision CONTROL --operation NEW_UUID` with the inspected values and a fresh UUID. Inspect that same UUID if the reply is lost. No command grants account access or trading rights. A pause prevents new entries and preserves unresolved requests. Use authorized Wallets readback to reconcile. If the authority is unreachable escalate to the designated host operator.

For development, check the [authorized assignment](docs/project-state.md#current-source-and-continuation) and [execution rules](AGENTS.md). Develop on the laptop. Qualify an immutable release in isolated Helsinki QA.

Use Linux x86_64, CPython 3.14.11, uv, Node 26.15.0 and npm 12.2.3. Run from the repository root. After changing API definitions, run `python3 -m polysia.api.export` in the locked environment before the check.

The [OpenAPI 3.1.0 entry](contracts/polysia.openapi.json) and relative schemas describe the operations of API version 1. The build generates the Fetch SDK and standalone browser validators offline. Shared errors use `Problem`. A 503 from `/health` uses `Unready`. [Status, evidence and readback rules](docs/architecture.md#workspace-api-contracts)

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

[Connect and verify](#connect-and-verify). Run `python3 tools/ops.py stop` on the host to stop services and retain data. For diagnosis use `docker compose ps`, `docker compose logs --tail 60 app` and `python3 tools/ops.py --help` in the same checkout.

Public wallet bookmarks are separate from linked accounts and simulated cash. Authorized operators can use the owner tunnel to run `python tools/import_watch.py --file PATH` with a local JSON object containing only `trading_wallet` and `label`. The importer reports an existing bookmark, confirmed creation, matching readback or an unconfirmed outcome. It never retries a write. [Check identity before retrying](docs/architecture.md#workspace-api-contracts) · [Authority](docs/architecture.md#public-wallets-and-account-authority)

Read the installed engine, SDK, database schema and revision with `python3 tools/ops.py status --json` or `GET /health`. Release archives embed the source revision. Direct working-copy builds report an unversioned build. [Verify running revisions and image IDs](docs/project-state.md#foundation-v25-release)

Independent Shadow, Shared Forward and Recorded Replay keep attributable observations, recorded source coverage, saved draft revisions and UTC journal evidence. Inspect or export through the documented API or the [Shadow operator commands](#shadow-operator-commands). A simulation pause preserves outstanding obligations. UTC period exports retain their journal ceiling and export time. An inconsistent financial receipt can leave a balance unavailable.

## Shadow operator commands

Use the installed application image through the host CLI. These commands emit JSON. A public run requires a saved draft UUID and its current revision. Activating a draft starts with public observation off.

```sh
python3 tools/ops.py shadow --help
python3 tools/ops.py shadow review "$DRAFT"
# Inspect the terms and use revision and review from the same response.
python3 tools/ops.py shadow activate "$DRAFT" "$REVISION" --review "$REVIEW"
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
python3 tools/ops.py shadow joint start "$ACCOUNT" --draft "$DRAFT_A" "$REV_A" --draft "$DRAFT_B" "$REV_B" --cash 20.00 --start-ms 1800000000000 --preview < tape.json
# Inspect both members, cash, source and mode before using the review from that response.
python3 tools/ops.py shadow joint start "$ACCOUNT" --draft "$DRAFT_A" "$REV_A" --draft "$DRAFT_B" "$REV_B" --cash 20.00 --start-ms 1800000000000 --review "$REVIEW" < tape.json
python3 tools/ops.py shadow joint export "$ACCOUNT"
# Use the version from the latest reviewed export for each command.
python3 tools/ops.py shadow joint step "$ACCOUNT" --version "$ACCOUNT_VERSION"
python3 tools/ops.py shadow joint export "$ACCOUNT"
python3 tools/ops.py shadow joint run "$ACCOUNT" --version "$NEXT_ACCOUNT_VERSION"
python3 tools/ops.py shadow joint export "$ACCOUNT" --from 2027-01-15 --through 2027-01-16
```

`step` records a decision or settles a pending simulated match. After interruption, inspect the reservation with `export` before advancing. Repeating the same creation request with the same account UUID retrieves the frozen account. Changing the inputs requires a new UUID. For a held restored account, inspect it before using `shadow joint release "$ACCOUNT" --version "$ACCOUNT_VERSION"`. [Replay input and journal semantics](docs/architecture.md#shadow-execution-and-reporting)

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
| [.codex/agents/polysia-reviewer.toml](.codex/agents/polysia-reviewer.toml) | Independent review scope and isolation limits |

Install only reviewed, pinned skills needed for the stage. Third-party bodies are excluded. Use the supported route and record verified versions with the assignment. Repository skills normally live in `.agents/skills/`.

## Delivery order

The [Master Plan](POLYSIA_MASTER_PLAN.md#10-delivery-sequence-and-engineering-harness) owns the dependency order and acceptance scope. Start from the owner-authorized assignment in [project state](docs/project-state.md).

## Project truth and operating state

Keep reproducible source and essential evidence in Git. Use protected operational stores and documented recovery for secrets, financial records and external commitments.

Runtime artifacts are pinned in the Docker and package lockfiles. Verify changes against the [technical baseline](docs/technical-baseline.md) and the installed build. Paid provider use requires explicit permission.
