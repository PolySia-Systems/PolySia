# PolySia

Research Polymarket traders, save drafts and simulate Predictions strategies in a self-hosted [NautilusTrader V2 workspace](docs/acceptance.md). Browse Predictions, Combos and Perps standings, monitor public wallets or run Independent Shadow, Shared Forward and Recorded Replay. Funded trading is disabled.

Fresh workspaces use schema 14 on PostgreSQL 19. Keep populated workspaces on their [matching release and recovery tools](docs/recovery.md#match-the-release-before-recovery). Check [current installation status and open gates](docs/project-state.md) before acting.

| Goal | Start here |
| --- | --- |
| Try a ranking with synthetic data | [Local preview](#preview-discovery) |
| Check an edit | Run `python tools/check.py` after [local setup](#preview-discovery). [Scope and required CI](POLYSIA_EXECUTION_SETUP.md#edit-and-test-the-workspace) |
| Use an authorized workspace | [Connect and verify](#connect-and-verify) · [Account recovery](#account-and-public-read-decisions) |
| Install a qualified archive | [Quick Install](#quick-install) · [Stop or diagnose](#run-the-development-release) |
| Inspect or resume simulated activity | [Shadow commands](#shadow-operator-commands) |
| Recover data or handle a failed update | [Match the release first](docs/recovery.md#match-the-release-before-recovery) |

## Preview Discovery

Use a fresh development checkout on Linux x86_64 with uv, CPython 3.14.11, Node 26.15.1 and npm 12.2.3. See [runtime pins](docs/technical-baseline.md). The first browser test needs Chromium system libraries. On a clean Linux host with setup permission, add `--with-deps` to the Playwright install command below, as in [CI](.github/workflows/ci.yml). From the repository root install the locked dependencies and build once.

```sh
uv sync --locked --no-dev --group test --no-build
. .venv/bin/activate
cd frontend
npm ci --ignore-scripts --no-fund --no-audit
npm ci --prefix generator --ignore-scripts --no-fund --no-audit
npm run build
node node_modules/@playwright/test/cli.js install chromium --only-shell
cd ..
python -B -m tests.discovery_preview
```

Open [Discovery](http://127.0.0.1:18785/), choose a ranking and inspect a trader. Use **Rank by** on a phone or the column headings on a wide screen. Select two traders to compare them. On a phone, open **Compare**. After changing filters, use **Return to ranking** to revisit saved picks when offered. This loopback preview supplies synthetic rankings and initial settings without a database, credentials or provider. Stop it with Ctrl+C. Rebuild after source edits. Use `--assets PATH` for extracted `/app/polysia/ui` files.

For a first test, run `npm --prefix frontend run required -- selected components.spec.ts` in the prepared checkout. It exercises formatting, keyboard navigation and focus without a running workspace. After an edit, [run the automatic check](POLYSIA_EXECUTION_SETUP.md#edit-and-test-the-workspace) from the root. Only the complete [Repository check](.github/workflows/ci.yml) qualifies a candidate for independent acceptance. It includes a real installation, controlled providers, PostgreSQL, separate browser modes and physical recovery on disposable targets.

## Connect and verify

For an authorized installation with the default ports, substitute your configured SSH alias in the laptop PowerShell checkout.

```powershell
.\tools\connect.ps1 -Server YOUR_HELSINKI_ALIAS
```

Leave the terminal open. The launcher forwards the workspace on port 18765 and monitoring on 18766, checks for an existing workspace and retries transient disconnects. Press Ctrl+C to disconnect. For a single workspace-only session use `ssh -NT -L 127.0.0.1:18765:127.0.0.1:18765 YOUR_HELSINKI_ALIAS`.

1. Open [health](http://127.0.0.1:18765/health). Check the expected project and release, readiness, Shadow mode and disabled Live. [Compare both service images](docs/project-state.md#verify-an-authorized-installation) on the host if the identity is uncertain.
2. Open the [workspace](http://127.0.0.1:18765/). Inspect standings or search for a public wallet. Library keeps original evidence and private notes. Settings owns defaults. Wallets tracks public trading addresses. Builder opens saved drafts and linked Independent simulations. Forward & Replay keeps two members on one simulated budget. Open [Operations](http://127.0.0.1:18765/?tool=operations) for service, reader, server restriction and recovery status.
3. Compare up to three Predictions wallets, assess a simulated budget and preview a draft in Builder. Saving an inactive draft requires a saved wallet and starts no run. If interrupted, keep the tab open and verify the exact record before retrying.

Public research requires no trading credentials. Private account access and funded trading require separate authorization.

## Find and revisit a trader

**Discovery** opens on **Leaderboard**. Turn on **Differences** to see changes relative to the inspected trader. Select a different trader to change the reference. **Buyer research** opens a saved Predictions sample in **Standard** when available. Each source keeps its own comparison picks in the tab. Switching between Standard and Advanced keeps your current traders, order and picks without starting a search.

Press **/** on Discovery or Library to filter the current list. **Escape** clears the filter. Filtering does not submit the text to a provider. **Find a wallet** is a separate public lookup. For a current Predictions trader, **Find in buyer research** opens the buyer list filtered to that address. An absent match applies only to this page. The sun or moon switches this tab between light and dark. Choose **Settings → Appearance for this tab** to follow the system or restore the workspace default. The tab override lasts through reload. Save a workspace preference in Settings to apply it to new tabs.

Use **Filters** to preview matching buyers before applying limits. Thresholds use values before rounding. Choose **Compare** with no picks to compare the first two visible traders or pick by name. Use **+** beside a buyer to add them to a comparison. The check mark removes that pick. Star a row to keep that trader in this tab. The star in the column heading switches between all matching traders and your starred subset. Remove a limit above the table without resetting the other filters.

In **Buyer research**, **Standard** gives a quick overview. Select **Advanced** to see the measures in the current layout. Choose **All 17** for the trader and all 16 measures. Use the research tabs on wide displays or the view menu in a smaller space. **Focus table** uses the width of the window and keeps the controls and notes in place as you scroll the rows. Return with the same button or Escape. The navigation can fold automatically to accommodate a wide table. Its toggle always lets you override that choice. With the default buyer order, a new layout starts with the highest review priority when comparable recorded results exist. A rank alone does not establish a priority. The copy duration appears only for matching whole-day simulation intervals. The daily bars cover the last 14 completed UTC days. Recent results cover up to 20 markets by first buy. Hover a number for its full precision or move across a chart to align matching observations. With the trader button focused, use Left and Right for daily values. Escape dismisses the readout. On narrow screens choose the main measure in **Standard**. **Advanced** shows the selected measures together under each trader. A dash means the value is unavailable. If the sort field moves off screen, its heading and direction stay beside the trader. Choose **Original order** to restore the page sequence. In Standard, the order menu stays beside Trader so you can change it again. The sample bar shows the displayed count, source and units. Open **Data notes** (the information icon) for the observation time, participant count and how to interpret the intervals. When tab storage is available, only the public addresses you star are saved for that list across reloads. Comparison picks belong to the current document and its verified evidence. In a comparison of compatible replays, **Inspect matching days** follows the same date across traders. **Without best day** excludes each trader’s own best day from their 14 daily results. It does not rerun the simulation.

On a verified, authorized research workspace open **Discovery → Buyer research**. Review **Scope and limits** before starting. The first check compares up to 100 all-time and 100 weekly Predictions entries with up to 500 public trade records. “Outside” means absent from both observed lists. An empty view tells you only what those samples covered. A name or an event never identifies a wallet by itself.

- Choose **Search once** for one check. Choosing two checks allows the supervisor to start the second 90 seconds after the first completes, including after you leave. The installation limits and original expiry still apply. In **Scope and limits**, a cap change pauses future work and preserves prior charges. Use **Check search receipt** after an interruption. If a later edit applies, use its current allowance. **Resume within grant** is explicit. **Stop & retire** releases the search result and keeps saved decisions.
- For automatic sampling choose **Cycles** in **Scope and limits**, check duration and total attempts and start once. Keep the worker running. Matching schedules share one budget. **Include market outcomes** checks up to 20 markets per cycle. **Include standing and PnL history** covers one buyer at a time. Both use spare attempts. Under **Scope and limits** open a dated result, then use **Open check** or **Latest result** without starting another search.
- To run a **local copy test**, first connect [a recording source](docs/acceptance.md#automatic-copy-checks). Choose a schedule with at least three checks and spare attempts. Select **Simulate copying with local recordings**, check the budget per run, entry amount and run limit, then start with simulation. This also requests public outcomes and history. The worker continues after you leave. No money moves.
- Choose **All 17** for the wallet and all 16 measures. A saved layout takes precedence. Select a sortable heading for descending order, ascending order or the original sequence on this page. Narrow screens group the measures under each trader. Open **Research measures** for dates, gaps and missing inputs. [Recorded replays and wallet fills](docs/acceptance.md#scheduled-predictions-evidence) supply copy, peer and inventory evidence. Sampling alone cannot recreate it. Scheduled results remain available for 90 days after expiry unless retired earlier. Retiring a search keeps its simulation journals.
- Browse outside buyers by sample order, observed dates, distinct markets or average purchase amount per market. Try one-event buyers or buyers last seen buying more than seven days ago. These use the retained sample. **Customize** changes the displayed measures and local order. Temporary questions leave your saved layout intact. A standing, profile or budget check can make additional public reads.
- Select up to three wallets and compare addresses, units and observation dates. A dash means a measure is unavailable. For recorded replays with the same dates, capital and 14 complete UTC days, **Without best day** excludes each wallet’s highest day independently. Dates excluded and execution rules can differ. This is a sensitivity check only. Comparing two compatible Independent Shadow histories uses the last 14 completed UTC days. Missing coverage, different terms or a missing valuation limit what can be concluded.
- **Review buyer evidence** in the sample bar shows your selection or up to three research picks. Open an earlier check to compare those same wallets with a later one. The public sample assumes one share per event before costs. The copy test checks recorded trader results and simulated returns after costs, including a one-second delay. **Compare selection methods → Costs and wallets** separates actual shared spend from independent estimates. A pass applies to that check and its terms only.
- Use **Save research** to keep a dated wallet observation in **Library**. From **Check budget in Builder**, choose **Assess budget** to check today’s sampled purchase separately. **Save budget evidence** retains the assessment. Review its terms before using it for an inactive draft. Custom entry windows can show historical timing for an identifiable Replay follower. Being inside a window does not guarantee a fill. Neither reviewing nor saving starts a run.

The ranking preview above has no research database. It cannot grant a search or persist a decision.

## Account and public read decisions

Open Wallets for public research. Connect account explains the current permission gap. The shipped service does not initiate private consent. Only the isolated test peer offers simulated reading. Check the trading wallet and signer separately. A pause hides private readings. Revocation does not settle commitments.

For a lost intervention reply, keep the original operation and order. Recheck access for that trading wallet. Reconcile the original receipt before issuing a new command. If receipts disagree, keep the reservation and original conflict reference. Do not retry the order or seal a contradictory ledger. Obtain authoritative evidence for the original order and follow [recovery](docs/recovery.md).

During an explicitly delegated **isolated exercise** use Wallets → Operator recovery for the nonsecret target. On the verified host run `python3 tools/ops.py execution inspect --target TARGET --operation ORIGINAL --json`. A missing receipt leaves the outcome unknown. Check the original control before intervening. With host intervention rights, use `python3 tools/ops.py execution pause --target TARGET --lifetime INSTALLATION --revision CONTROL --operation NEW_UUID` with the inspected values and a fresh UUID. Inspect that same UUID if the reply is lost. No command grants account access or trading rights. A pause prevents new entries and preserves unresolved requests. Use authorized Wallets readback to reconcile. If the authority is unreachable escalate to the designated host operator.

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

Use a fresh project with unused volumes and loopback ports for PostgreSQL 19. Follow [recovery and update boundaries](docs/recovery.md) before touching a populated workspace.

Open the trusted `git archive` export of the qualified commit on Linux x86_64. The host needs Python 3.10+, Docker Engine with Compose and operator access to the daemon.

```sh
python3 tools/ops.py install
```

On first interactive use, Quick Install downloads up to 1.7 MB of locked PyPI wheels into the operator’s private cache. Host Python runs the verified Rich display directly after a hash check. Installation continues in plain text if the display is unavailable.

Quick Install builds the locked runtime, initializes PostgreSQL, provisions Grafana, starts both application services and checks them for release identity and Shadow readiness. It reports monitoring failures separately and prints the readiness endpoint and Grafana port. The default monitoring port is the workspace port plus one. Override it with `POLYSIA_MONITOR_PORT`.

Repeating install on a healthy matching release checks storage ownership, the update hold, service images and the current catalog. It skips initialization and leaves running product services in place. If only monitoring needs repair, use `python3 tools/ops.py monitoring start`. If a hold is present, inspect the installed update agent before retrying.

[Connect from the laptop](#connect-and-verify). After interruption, repeat Quick Install with the same directory, project and port. For an existing release follow [staged update and recovery](docs/recovery.md).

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

Public wallet bookmarks are separate from linked accounts and simulated cash. Authorized operators can use the owner tunnel to run `python3 tools/import_watch.py --file PATH` with a local JSON object containing only `trading_wallet` and `label`. The importer reports an existing bookmark, confirmed creation, matching readback or an unconfirmed outcome. It never retries a write. [Check identity before retrying](docs/architecture.md#workspace-api-contracts) · [Authority](docs/architecture.md#public-wallets-and-account-authority)

Read the installed engine, SDK, database schema and revision with `python3 tools/ops.py status --json` or `GET /health`. Release archives embed the source revision. Direct working-copy builds report an unversioned build. [Verify running revisions and image IDs](docs/project-state.md#verify-an-authorized-installation)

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

Use [backup and recovery](docs/recovery.md#create-and-keep-a-recoverable-copy) for the operator command, storage limits and checksum. The private loopback API streams an archive through authorized `POST /operations/backup` with an empty body and matching Origin. Verify byte count and SHA-256. The unencrypted SQL contains private data. Keep it with its receipt in protected storage off the host.

[Restore separately](docs/recovery.md#restore-into-an-independent-installation) with the matching trusted tools. Inspect the new project, rotated identity, held obligations and remaining authority before starting writers. A source revert cannot undo financial effects.

## Project references

[Requirements and milestones](POLYSIA_MASTER_PLAN.md) · [Evidence and limits](docs/acceptance.md) · [Architecture and API](docs/architecture.md) · [Contributor entry](AGENTS.md) · [Routing and qualification](POLYSIA_EXECUTION_SETUP.md)

Keep secrets, financial records and external commitments in protected operational stores. Paid services and private or funded actions require explicit authority.
