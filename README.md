# PolySia

PolySia is a self-hosted workspace for researching Polymarket traders, saving strategy drafts and running simulations in NautilusTrader V2. The current development baseline supports public Predictions, Combos and Perps discovery, watched wallets and a simulated Predictions copy strategy. Funded trading is disabled. See the [acceptance index](docs/acceptance.md) for verified scope.

For a simple Persian owner guide, read [START_HERE_FA.md](START_HERE_FA.md).

## Quick Install

On the supported Linux x86_64 host, open the trusted release directory exported with `git archive` from the qualified commit. The host needs Python 3.10 or later, Docker Engine with the Compose plugin, and an operator who can access that daemon. Run:

```sh
python3 tools/ops.py install
```

Interactive Quick Install first verifies a small Rich display against the operator wheel hashes from the release lock. On first use it downloads up to 1.7 MB from the locked PyPI files into the operator’s private cache. Host Python runs the verified wheels directly. The installer continues in plain text if the display is unavailable.

The installer builds the locked runtime, initializes PostgreSQL, provisions local Grafana, starts both application services and checks their release and Shadow readiness. It reports monitoring failures separately. It prints the workspace address. On the owner laptop, open the protected tunnel with `.\tools\connect.ps1 -Server YOUR_HELSINKI_ALIAS`. After an interruption, repeat Quick Install from the same directory using the same project and port. The Grafana port defaults to the workspace port plus one. Set `POLYSIA_MONITOR_PORT` when you need a different loopback port. Use the [staged update and recovery route](docs/recovery.md) to change an existing release.

## Start

1. Open a local checkout of this repository on the development laptop.
2. Read the current task and evidence in [project state](docs/project-state.md).
3. Develop locally and validate the identified revision on the authorized Helsinki host.

Explore the three public families in **Discovery**, open a trader profile, inspect the history and add up to three traders to a comparison. Choose **Save trader** to keep its observed standing. For a saved Predictions trader, **Open Strategy Builder** opens the draft editor.

In **Saved workspace → Saved traders → Review saved rank**, compare the saved Predictions standing with the latest comparable public read. The page shows the provider window, UTC capture times, and the reason a comparison is available or missing. Refreshing this page leaves strategies and runs unchanged. [Rank comparison contract](docs/api/selection-review.md)

The installed release serves its bundled frontend dependency notices at `/ui/third-party-notices.txt`.

The release image builds one React and TypeScript workspace with the locked Node LTS toolchain. Python serves the generated assets for Discovery, saved research, independent Shadow, shared Replay, Wallets and Operations. If Operations fails to load, open `/health` or run `python3 tools/ops.py status --json` on the host. For a local client build, run `npm ci --ignore-scripts` followed by `npm run build` inside `frontend/`. [Product architecture](docs/architecture.md)

## Run the development release

Use the Linux x86_64 checkout on the designated host with Docker Compose and host Python 3.10+ for operator commands. Docker builds the pinned standard CPython 3.14.10 environment. PostgreSQL 18.7 uses a local Unix socket. The HTTP service binds to host loopback.

```sh
python3 tools/ops.py setup
python3 tools/ops.py start
python3 tools/ops.py status --json
```

Quick Install, setup, start, stop, status and monitoring use the verified display on an unprivileged interactive terminal. Start reads the actual workspace identity and Shadow protection after the services become ready. Backup and restore report progress on stderr and write their JSON receipts on stdout. The privileged updater uses its independent plain display. Use `NO_COLOR=1` for plain output. Read workspace readiness with `python3 tools/ops.py status` and use `status --json` for its machine receipt. After an interruption or a lost receipt, inspect the named project from the same release directory before retrying.

On Windows, run `.\tools\connect.ps1 -Server YOUR_HELSINKI_ALIAS` in PowerShell to keep the owner SSH tunnel connected. Leave that terminal open and use Ctrl+C to disconnect. The launcher retries transient disconnects and checks an existing local workspace. For a single SSH session, forward port 18765 with `ssh -NT -L 127.0.0.1:18765:127.0.0.1:18765 YOUR_HELSINKI_ALIAS`. Open [the local workspace](http://127.0.0.1:18765/) or [operations](http://127.0.0.1:18765/operations). Run `python3 tools/ops.py stop` on the host to stop services and retain data. For diagnosis, use `docker compose ps`, `docker compose logs --tail 60 app` and `python3 tools/ops.py --help` in the same checkout.

Open **Wallets** to inspect public Predictions positions and valuation. If you have a public signer or profile address, open **Find a trading wallet**. Choose **Use this trading wallet** to fill the address, then enter a private label and choose **Save wallet** to keep it. You can also import the public-only laptop record with `python tools/import_watch.py` over the owner SSH tunnel. The view and its source/authority limits are documented in [the account boundary](docs/architecture.md#public-wallets-and-account-authority).

The Operations screen and `python3 tools/ops.py status --json` report the installed engine and SDK versions. Builds from `git archive <commit>` also report their embedded source revision. A direct working-copy build displays an unversioned status. Use the actual image digest and trusted deployment receipt when qualifying a release.

Build disposable deployments against a fresh database. Use the [operator guide](docs/recovery.md) for product backup, restore and supported updates.

Open a saved draft and select **Start Shadow**. To sample future public activity, select **Monitor public activity** for that run. **Pause new entries** preserves simulated obligations. Inspect an outcome and its ledger through **Shadow runs** and **Download evidence**. For controlled replay and recovery, use the [Shadow operator commands](#shadow-operator-commands).

Open **Shadow runs → Shared Shadow accounts** to follow public Predictions activity with two saved **Exit on a later observed sale** strategies. Enter their shared simulated starting cash and per-outcome limit. Creating the account saves those revisions with both strategies paused. **Enable public monitoring** starts observation. Use **Resume entries** separately for each strategy you choose. **Refresh account** shows the recorded poll, positions, recent decisions, fees and available funds. **Stop monitoring and pause entries** stops public observation.

Open **Shadow runs**, select **Shared-account replays**, choose two saved strategy revisions, enter one shared starting balance in simulated USD and select the UTC replay start. Upload a local JSON observation file of up to 64 events (256 KiB). Use **Step once** to inspect each reservation and match, or **Run remaining tape** to advance until complete. Each saved replay has a bookmarkable URL. Reopening its page preserves controls and obligations. For the tape format and operator commands, use the [Shadow operator commands](#shadow-operator-commands).

## Reuse observations and review a simulated period

Open **Shadow runs**, inspect a run and choose **Use these observations in a shared replay**. Select a recorded window, two saved strategies following its wallet, and a starting budget. The experiment retains its original observations, input coverage and receipt times. Open **Model and input identity** to check them. Recorded observations advance the settlement clock. Poll-only ticks and observations across unresolved data gaps are excluded.

The same run detail offers a UTC date range report. Compare opening and closing cash, reservations, historical purchase cost, actual simulated shares, settlement and posted returns. The downloaded JSON contains the displayed evidence with its journal ceiling and export time. An inconsistent financial receipt can leave a balance unavailable.

## Shadow operator commands

Use the installed application image through the host CLI. These commands emit JSON. A public run requires a saved draft UUID and its current revision. Activating a draft starts with public observation off.

```sh
python3 tools/ops.py shadow --help
python3 tools/ops.py shadow activate "$DRAFT" "$REVISION"
python3 tools/ops.py shadow status "$RUN"
python3 tools/ops.py shadow pause "$RUN"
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
python3 tools/ops.py shadow joint step "$ACCOUNT"
python3 tools/ops.py shadow joint run "$ACCOUNT"
python3 tools/ops.py shadow joint export "$ACCOUNT" --from 2027-01-15 --through 2027-01-16
```

`step` records a decision or settles a pending simulated match. After interruption, inspect the reservation with `export` before advancing. Repeating the same creation request with the same account UUID retrieves the frozen account; changing the inputs requires a new UUID. For a held restored account, inspect it before using `shadow joint release "$ACCOUNT"`. [Replay input and journal semantics](docs/architecture.md#shadow-execution-and-reporting)

## Download and recover a workspace backup

Open **Operations → Workspace backup → Prepare backup** through the local SSH tunnel. When the receipt appears, select **Download SQL backup** and keep the SHA-256 separately. Save both on an owner-controlled device outside the source host. The unencrypted SQL file contains private workspace settings, selections, watchlists, drafts and simulated financial history. Protect it like the workspace itself.

The same archive builder is available while the website is stopped. On the installed Helsinki checkout, use `python3 tools/maintenance.py backup /private/owner-backups/workspace.sql` with the source database running and the release image built. For recovery, copy the owner-held archive to a mode-700 directory outside the checkout, set the file to mode 600 and run `python3 tools/maintenance.py restore /private/owner-backups/workspace.sql --sha256 "$RECEIPT"`. The operator command creates a new database-only project and returns its name. Inspect retained obligations before starting the restored workspace. If interrupted during preparation or download, use **Prepare backup** again. The owner browser holds one bounded archive in memory until the tab closes or a new preparation replaces it. [Backup scope and recovery](docs/recovery.md#restore-into-an-independent-installation)

## Where each fact belongs

| File | Purpose |
| --- | --- |
| [POLYSIA_MASTER_PLAN.md](POLYSIA_MASTER_PLAN.md) | Product scope, selected baselines, milestone dependencies and acceptance contracts |
| [AGENTS.md](AGENTS.md) | Execution, authority and repository entry rules |
| [POLYSIA_EXECUTION_SETUP.md](POLYSIA_EXECUTION_SETUP.md) | Routing, scheduling, isolated execution, role briefs, cold handoff and recovery |
| [docs/project-state.md](docs/project-state.md) | Current mission, installed target and open gates |
| [docs/acceptance.md](docs/acceptance.md) | Requirement IDs and scoped evidence status |
| [docs/technical-baseline.md](docs/technical-baseline.md) | Qualified runtime, compatibility and source limitations |
| [docs/capabilities.md](docs/capabilities.md) | Task-specific skill/tool choices, provenance and installation proof |
| [.codex/config.toml](.codex/config.toml) | Project model preferences and support-agent routing |
| [.codex/agents/polysia-routine-executor.toml](.codex/agents/polysia-routine-executor.toml) | Routine executor role |
| [.codex/agents/polysia-executor.toml](.codex/agents/polysia-executor.toml) | Complex/core executor role |
| [.codex/agents/polysia-reviewer.toml](.codex/agents/polysia-reviewer.toml) | Independent reviewer for all due scopes; instructions alone are not a security sandbox |

Third-party skill bodies are not included. Install reviewed, pinned, stage-relevant skills through the supported route; repo-local skill assets normally belong in `.agents/skills/`. Record proven installations in the existing capability lock manifest. Do not install a whole overlapping ecosystem just to complete a checklist.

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

Runtime artifacts are pinned in the Docker and package lockfiles. Verify changes against the [technical baseline](docs/technical-baseline.md) and the installed build. Public discovery needs no trading key. Funded authority and paid provider use are never implied by this package.
