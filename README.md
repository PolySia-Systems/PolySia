# PolySia

PolySia is a private Polymarket workspace for public research, strategy simulation and bounded order review. NautilusTrader submits orders through one worker per wallet. **Funded use remains unqualified. Keep sends halted during verification.**

## Quick Install

Use [the Windows launcher](tools/connect.ps1) from an independently trusted, matching package. Keep the extracted tools and polysia directories together in a protected local folder. Choose **Run with PowerShell** in Explorer. No commands or project settings are needed. Use the same private shortcut for subsequent visits.

- The prepared Linux x86_64 host needs verified root SSH access, Python 3.10+, Docker Engine with Compose, GNU utilities, local storage and private loopback ports 18765 and 18766. Verify the SSH host key independently before opening. Never accept a replacement key from the installation prompt.
- The Windows laptop needs PowerShell with Windows Forms and the OpenSSH client including SCP. Use a configured SSH alias for custom ports. The laptop needs no GitHub credentials.
- For **Install and open**, select the original candidate ZIP and release-receipt ZIP from one successful CI run, then enter the independently verified SHA-256 from the receipt artifact metadata. Keep the default project and ports. No simulation or wallet is needed. The launcher checks the receipt and uses the pinned image and existing installation controls.
- For **Open**, use the same verified SSH alias. Check the workspace identity before sign-in. A project label selects storage. It never authorizes an order. If setup is interrupted, check its status first. Repeat **Install and open** with the same archives, digest and ports only for the same verified unfinished setup. If ownership, status or release is uncertain, preserve the data and ask the operator to verify the target, tools and original installation.

[Continue to private sign-in](#connect-and-verify). The remaining release procedures are for operators.

### Install an official release

The matching [installer](tools/install.sh) must be on `main` and an approved immutable [release](https://github.com/PolySia-Systems/PolySia/releases) must exist. If either is missing, stop here.

Both root and the update service need a [GitHub CLI](https://cli.github.com/) that supports `gh release verify`, `gh release verify-asset` and `gh auth status --active --no-refresh`. If a command or flag is missing, upgrade the CLI before retrying. The installer checks the active github.com account without prompting for a token.

On the **server**, copy this whole line from a trusted copy of this guide. It checks the installer against a pinned SHA-256. If the check fails, stop and check the current guide. For a different project or port, export `POLYSIA_PROJECT` and `POLYSIA_PORT` first. For workspace port 65535, also export a different `POLYSIA_MONITOR_PORT` such as 18800.

```sh
(f=$(mktemp) || exit 1; trap 'rm -f -- "$f"' EXIT; trap 'exit 129' HUP; trap 'echo "Interrupted  Repeat Quick Install when ready." >&2; exit 130' INT; trap 'exit 143' TERM; echo 'Running  Downloading the PolySia installer...' >&2; curl -qfs --max-time 30 --max-filesize 32768 https://raw.githubusercontent.com/PolySia-Systems/PolySia/main/tools/install.sh -o "$f" || { echo 'Failed  Check GitHub access and repeat Quick Install.' >&2; exit 1; }; printf '%s  %s\n' 43f4d9976da742deff1aee25f99b1745042bc88652f956a29e0c3edec5e71e33 "$f" | sha256sum --status -c - || { echo 'Failed  Installer checksum mismatch. Check the trusted guide.' >&2; exit 1; }; trap 'exit 130' INT; sh "$f")
```

This separate stable-channel bootstrap verifies the immutable release and image, starts the services with Live disabled and enables update discovery. Only the owner can approve a release switch. Stable setup cannot adopt private storage or provide signing authority.

**Read the result.** The five checks cover host and image, storage, private monitoring, app and worker, then HTTP and running images. Elapsed time covers these checks only. Release acquisition and updater work are separate. Missing monitoring images download while Grafana builds. Verified reuse skips that work.

The bootstrap prints plain text. In interactive UTF-8 terminals, only status symbols use color. When space permits, the live timer keeps one row free below it. After a resize, the current step prints periodic updates without clearing earlier output. Commands stay on separate lines even if the terminal wraps them. Redirected output is plain. Set `NO_COLOR=1` for plain terminal output.

- **Ready** — continue on the laptop. Check feed status and worker progress separately in Command Center.
- **Partial, Failed or Interrupted** — check status from the selected directory if present. Keep the data and repair the reported issue first. For [monitoring](docs/operations/monitoring.md#collection-and-service-recovery) or another incomplete official install, export `POLYSIA_RELEASE_TAG` with the printed tag and repeat the original command with the same project and ports. Even 5/5 can precede an updater or completion record failure.
- **Already installed** — repeating the same release reads status only. Stopped services stay stopped. A verified local image is reused. Return through your saved shortcut.

## Connect and verify

1. Choose **Open** in the verified launcher or open the saved PolySia shortcut. The window and browser must show the same last eight installation characters. Disconnect on a mismatch.
2. Enter the two-minute owner code in the matching private page, verify the installation after sign-in and choose **Hide code**. Keep the private window open for wallet setup. Choose **New sign-in** after a reload, logout, expiry or missed challenge.
3. Before leaving, inspect account controls and outstanding orders. Choose **Lock this tab** from the workspace identity menu, then choose **Disconnect**. The tunnel can close while an authorized server mandate continues. To return after an interruption, reopen the same shortcut. Approve a restart only for the expected stopped installation. A restarted writer needs new permission.
4. The shortcut pins the launcher and public target. If a shortcut is stale or Windows reports a mismatch, leave it closed. For a supported installation, verify the launcher hash against the trusted package for the installed release. Move the old shortcut off the desktop and choose **Open** in that matching launcher to create a new shortcut. Verify the workspace identity again. Keep both ports private. See the [monitoring guide](docs/operations/monitoring.md) for the separate monitoring connection.

### Operator access

Through the verified tunnel, using the default ports:

1. Check [health](http://127.0.0.1:18765/health), project, revision and worker readiness. Compare [both running images](docs/project-state.md#verify-an-authorized-installation) with the receipt. A verified owner installation starts with a global send halt. Test and maintenance roles must have Live disabled.
2. Open the [workspace](http://127.0.0.1:18765/). Discovery compares public standings; Library retains evidence and notes; Settings owns preferences; Accounts manages connections and public watches; Builder manages drafts and Independent runs; Forward & Replay shares simulated budgets.
3. [Command Center](http://127.0.0.1:18765/?tool=operations) shows service, reader, restrictions and recovery status. A saved draft starts no run. Inspect the original record after interruption before retrying.

A protected operator can invalidate outstanding codes and panel sessions with `python3 tools/ops.py owner revoke`. Panel access expires after an hour or reload. Revoking panel access leaves separately authorized work subject to its own controls.

### Connect for Live

On a verified owner installation, open **Accounts → Check account access → Connect for Live**. Use an existing owner-controlled Polymarket Deposit Wallet with the required venue permissions. Public addresses, delegated signing keys and other wallet types cannot establish this owner authority. Choose the expected wallet if known. Select eligible new markets for automatic copy or a fixed outcome for a separate manual plan. Check the shared ceiling, fees, per-order limit, instruction count, allowed sales and duration. A request reserves nothing.

Choose **Request launcher connection**, then **Connect wallet** in the verified private window. Enter the owner key there once. Never put a Live signing key in a browser field, message, command or file. Choose **Finish connection** in Accounts. Verify the full Deposit Wallet, owner signer, effective expiry and available funds. Cancel a stale request. If the route, signer or venue permission cannot be confirmed, check eligibility and existing permissions before requesting again. The launcher cannot create a missing grant or move funds. For ordinary viewing use [independent read access](#account-and-public-read-decisions).

## Other tasks

[Preview sample data](#preview-discovery) · [Test a private candidate](#install-a-qualified-candidate) · [Build from source](#build-a-development-release) · [Operate](#run-the-development-release) · [Recover](docs/recovery.md) · [Develop](AGENTS.md)

### Install a qualified candidate

Use **Install and open** under [Quick Install](#quick-install). The private candidate route verifies the receipt, source and prebuilt image. It leaves the stable channel unchanged. The accompanying PostgreSQL and monitoring services use the project's pinned dependencies. A protected creation record beside the release binds the target, ports and observed resources to the initial database identity and send halt. Keep that record in place until setup completes. Changed source, an occupied unrelated target or unverifiable storage stops setup. Never clear or rename storage to bypass a hold.

During qualification use a disposable, disconnected installation with synthetic identities, instrument evidence and a controlled venue. Inspect the approved image, revision, receipt, launcher and actual send counts. Keep qualification separate from funded use.

### Build a development release

```sh
python3 tools/ops.py install
```

Builds the locked runtime, initializes PostgreSQL and starts the app, worker and optional monitoring, with separate failure and readiness reporting. The default workspace/monitor ports are 18765/18766 (monitor = workspace + 1); override monitoring with `POLYSIA_MONITOR_PORT`. Repeat from the same directory, project and port to verify or repair a healthy matching installation. An update hold requires [operator recovery](docs/recovery.md#apply-an-operator-staged-application-update), not reinitialization. Monitoring can be repaired separately.

For a root-controlled systemd installation, follow [stable update setup](docs/recovery.md#install-the-stable-channel) to include host-managed update discovery. Owner approval is required for each switch.

## Preview Discovery

Use Linux x86_64 and the [pinned development tools](docs/technical-baseline.md). In a fresh checkout:

```sh
python tools/sync.py --test
. .venv/bin/activate
cd frontend
npm ci --ignore-scripts --no-fund --no-audit
npm ci --prefix generator --ignore-scripts --no-fund --no-audit
npm run build
node node_modules/@playwright/test/cli.js install chromium --only-shell
cd ..
python -B -m tests.discovery_preview
```

Open the [local entry](http://127.0.0.1:18785/) to check static delivery. Compare the interface with the [approved HTML](DESIGN.md#verify-the-design-source). A rendered page alone does not establish a working connection. Do not deploy this revision or use it for trading.

Run `npm --prefix frontend run required -- selected boundary.spec.ts` for isolated data checks. Run `python tools/check.py` from the root after edits. [Execution and CI](POLYSIA_EXECUTION_SETUP.md#edit-and-test-the-workspace) govern qualification.

## Find and revisit a trader

- In **Discovery**, choose a market and time period. Change the sorting or filter the page. Press **/** to search for a public name, profile URL or wallet. Press Enter to inspect a match. Check the market shown before **Check standing**. Escape closes the sheet. **Back to rankings** leaves buyer research.
- **Start with a budget** checks up to three new Predictions wallets with reported volume per page, across at most four pages. Set a total, entry allowance and holding preference. Choose **Check matches** and **Review in Builder**. Review the original observation before refreshing. A sampled fit cannot guarantee a fill.
- Choose **Standard** for essentials or **Advanced** to inspect the available measurements. Use **Columns** to review and pin a field. If saving is interrupted, **Close and keep request** leaves Command Center reachable. Choose **Review pending column change**, then **Check saved settings**. Retry only the identical settings after the unchanged revision is verified. Stars mark a public wallet in this tab. **Focus mode** expands the table on desktop. A dash means unavailable.
- Choose **+** beside up to three traders from one ranking and open **Compare**. If the market changes, return to that ranking or use **Clear comparison**. **Trader PnL** compares public changes at identical observations. **Copy PnL** uses compatible simulations over 14 completed UTC days. **Inspect matching days** shows the aligned inputs. **Exclude each trader’s best day** removes that trader’s own largest day, using the earliest tie, without rerunning the simulation. Check replay terms separately. For **Predictions**, verify the proposed dates from the device clock before **Compare 14 closed UTC days**. Retry the same interval for a linked Shadow run with missing evidence. Individual verified days can remain available even when a total is unknown. Missing or incompatible evidence leaves a gap.
- Return to the recorded view and choose **Save comparison** for two or three matching picks. In **Library → Session comparisons**, use **Open comparison** to check the original observation. Reselect if the source changed. Groups clear on reload or sign-out. Saving a group never submits an order.
- **Command Center** shows installation readiness, public read limits and maintenance. Check installation holds here even if research is unavailable. Use **Settings** for optional account and system notices in this tab. Mandatory order warnings remain visible in the account controls.
- Open **Research tools** and review the read attempts, checks and minutes. The initial check covers up to 100 all-time and 100 weekly Predictions entries and 500 public trade records. “Outside” means absent from both observed lists, not the population. Search once or use bounded cycles, including optional outcomes/history. After an interruption, choose **Review pending research request** in Discovery and **Check original request**. Only a verified missing receipt offers **Retry identical research request**. **Apply ceiling** pauses future work. **Resume** is explicit. **Stop** retains saved decisions and journals. Open existing checks without starting another search. For a local copy test, connect the [authorized recording source](docs/acceptance.md#automatic-copy-checks), choose ≥3 checks with spare attempts, select **Test copies on supplied recordings**, review per-run budget/entry/run limit and start. Outcomes and history also use public attempts. The worker continues after you leave.
- After a standing check, choose **Save to Library**. Check any unresolved save before retrying the original values. Keep this tab open until private notes and changes are confirmed. If another tab edits or archives the same record, check both revisions in Library, including **Show archived**. Resolve conflicting fields explicitly and review the combined values before saving. In **Builder** choose the saved trader, **Check budget** and **Save decision** to retain dated observations. Public samples alone cannot prove copy viability. [Selection and source semantics](docs/api/selection-review.md) · [Interaction requirements](docs/product-interaction-requirements.md).

## Account and public read decisions

Public wallet research requires no trading credentials. For independent reads on your verified installation, obtain a fresh owner code and sign in. In **Accounts**, choose **Check account access**, then **Connect read access**. Set 1 to 24 hours (default one). Use **Use delegated CLOB read access** only for an existing delegated signer with a verified owner. Choose **Request read access**. In the verified private launcher choose **Read access** and match the eight-character request code. The key can control funds. Only use the matching protected launcher prompt. Never enter a key in a browser, message, command, file or support request. PolySia checks an existing grant. It cannot register an account or create a missing grant. Check issuer, scope and expiry at Polymarket.

Return to **Accounts → Check account access** and choose **Select account**. Verify the full wallet, signer, network, permission, expiry and observation time. **Save label** stores a local name. The name never identifies the account for a command. **Renew read access** replaces access for the verified owner. Accounts and Command Center remain accessible if research is unavailable.

Cash, portfolio value and available funds answer different questions. If orders or restrictions time out, use **Refresh funds** again. A balance alone cannot establish spending power. **Open positions** and **Redeemable** show separate quantities from the same observation. If valuation fails, check the timestamp on verified positions and use **Refresh positions** to retry. Check incomplete or conflicting inventory at Polymarket before acting.

Order commitments cover the wallet. Signer trades may be narrower. Wallet activity can contain the same trades. Filter the current page or choose **Older activity** to inspect earlier records in that snapshot. Continue if the search is incomplete. Check corrections separately. Refresh after an interruption. Partial coverage cannot establish inactivity.

In Discovery open a Predictions trader, choose **Check standing**, then **Save to Library**. In Builder select **New draft**, choose the saved trader, enter a name and fixed amounts, then **Preview** and **Save inactive draft**. On a saved revision **Review Shadow** starts a separate simulation review with virtual cash. **Review Live eligibility** checks eligibility. Saving and preview authorize zero debit. Use **Copy budget** to review wallet permissions separately.

Verify the selected trader, funding wallet and signer. Choose **Review Live permission for this wallet**, set limits including fees and choose automatic copy deliberately. Review the saved policy, permitted outcomes, price and slippage limits, amounts, weights and expiry. Choose **Review exact terms** and verify all terms again. **Confirm Live mandate** authorizes only this plan. Up to 16 admitted outcomes share the same wallet limits. Only eligible new signals can qualify. For manual trading, choose **Review manual orders without a leader** and approve each instruction separately.

If confirmation is interrupted, reopen the same plan and choose the original funding account. Compare the saved plan reference, members, fees and mandate. **Check original mandate** retrieves that request or permanently blocks it before a new review. A missing result cannot establish refusal. Check current controls in Accounts before continuing. A recovered receipt cannot restart a stopped strategy.

A saved edit affects future reviews. Automatic copy starts off. Select the saved leaders and any separate strategies in Builder. Check the shared ceiling, weights, exit rules, expiry and worker before confirming. Fresh signals can then trigger orders with the browser closed. Manual buys still need individual approval. An immediate buy caps spend and can receive more shares at a better price. Use fixed entries here. Strategies requiring an exact quantity need a different venue guarantee.

Check the wallet timestamp and the last complete check of all leaders separately. Even an empty scan advances coverage. A gap means some events may be missing. Review outstanding orders, pause new entries and arrange fresh permission before resuming. In the statement, Live and isolated identify the execution setting. Manual and copy identify the decision. An authenticated resting maker order can establish a source outside this immediate-order writer. Missing receipts leave origin unknown. Partial data or an unlinked reduction leaves the remaining split unresolved.

On return, inspect the last observation, skips, orders and fees under Accounts. **Cancel unsent reservation** can withdraw only a local reservation. **Pause entries** under Orders and commitments blocks new and queued entries while authorized exits can continue. **Pause member** for a leader or strategy also suspends its exits. **Stop mandate** ends new decisions and withdraws all unsent instructions. A manual sale needs its own permission, a settled opening, the share quantity, a minimum price and a fee ceiling. Existing orders can fill and positions remain open. Check settlement and manage any remaining provider orders at Polymarket. Neither a worker restart nor a saved edit resumes automatic copy.

After read expiry or app restart, replace the expired connection with the same verified owner and wallet. Treat leader coverage during the interruption as unknown. Check outstanding orders and prior activity. After an owner pause or expiry, a new review requires settled orders, no blocking hold and a renewed launcher connection. Confirm the new plan separately. Earlier purchases and fee commitments still count against the wallet limits. A new run can reduce only the earlier purchases listed in the confirmed transfer, up to their remaining settled quantities. A new read connection cannot send an old instruction. Recheck a delayed result by its original order, and leave unidentifiable sends held. A terminal stop stays in force. **Download page JSON** checks the selected page, included funds, signer and connection again. If access or evidence changes, refresh the statement and review it again. Keep each page private. Page JSON v3 replaces `availableForDebits` with `cashAfterCommitments` and `nextBuyCeilingIncludingFees`. The first amount can remain positive when buys are halted or the instruction allowance is exhausted. A missing ceiling means capacity is unverified. Price, fees, depth and permission still require a fresh order review.

On returning to Accounts, check any warning before placing another order. Choose **Check account access**. Use **Show outstanding details** for a removed connection when available. Choose **Find original receipt** from the warning to locate the matching wallet and intent. **Resolve original approval** checks a missing approval. **Reconcile receipt** checks a recorded order. When the result is unknown, check the original order at the provider. Never send a replacement solely because a reply is missing.

Pause stops new local decisions in scope. Disconnect clears local access. Remove also clears local wallet history but preserves required financial receipts. None cancels an order or revokes the provider's grant. Manage provider permissions at Polymarket. Access ends on expiry or app restart. Use a new sign-in and replace expired access to read again. Keep unknown reservations until reconciled and follow [recovery](docs/recovery.md).

**Installation controls.** A verified setup starts halted, including sales. A wallet confirmation never lifts a global restriction. Before lifting any restriction, obtain separate authorization, inspect each wallet and mandate in **Accounts**, and reconcile outstanding orders. Existing permissions may act immediately on new signals. In **Command Center**, use **Check restriction** and verify the installation, current state and reviewed revision. The change applies to all eligible wallets. Close the review to leave the restriction unchanged.

- From **halted**, choose **Resume sales only → Confirm sales only** to permit previously authorized sales while keeping buys blocked. Verify **entries_paused**.
- From **halted**, **Resume buys and sales → Confirm buys and sales** releases both restrictions. From **entries_paused**, **Resume buys → Confirm resume buys** releases the buy restriction. Verify **open**.
- From **open**, **Pause entries → Confirm pause entries** blocks new buys and leaves authorized sales available. Verify **entries_paused**.

A release requires verified readiness and a matching restriction. It grants no wallet permission. Check the resulting restriction again. If confirmation is missing, verify the original change before taking any further action.

If a better fill adds shares, inspect **Exit coverage and missing capacity**. It shows remaining shares and the cumulative order, per-order, turnover and fee limits needed for one full sale per opening at recorded rates. A shortfall blocks increases. Eligible reductions and reconciliation remain available. Pause entries, settle outstanding orders, renew the signer scope and choose **Exit-only decision** in Builder. Compare every original purchase and the new limits. Confirmation allows only reviewed reductions. Liquidity and execution are uncertain. A missing token approval holds that token until a fresh check succeeds. Uncertain shared evidence holds the wallet.

**Operator maintenance.** Reconcile pending effects, verify custody and settle outstanding positions before a planned shutdown. A stopped account cannot restart itself. Keep supervision available for outstanding effects. Choose **Halt sends** in Command Center and verify the installation-wide hold before using `python3 tools/ops.py execution maintenance` on the protected host. Verify both services have Live disabled before maintenance or recovery. A reset cannot undo an order. Return through verified setup and review fresh authority separately.

**Command Center → Read limits** shows the current ceiling and a public tab fingerprint. Verify the installation and run the displayed authorization command on that host. Choose **Refresh limits**. Authorization expires after five minutes. A saved limit applies installation-wide. Leave a field empty to restore its default. Compare both values and the revision under **Preview limits** before **Apply reviewed limits**. After a lost reply use **Check original change** in the same tab, then compare the worker revision with the saved revision. If the original is still uncommitted, only **Retry identical limit change** can resubmit that same reference on the same revision. A hold may prevent receipt lookup even after a successful change. Restore access and check the original reference again. Only a confirmed competing change to that revision permits discarding a conflicting edit. The following commands are the host alternative. From the matching installation, review both effective values and use the exact lifetime/revision/reference from the preview. In the CLI, omission preserves a value and `auto` resets only the named override.

```sh
python3 tools/ops.py reads inspect --json
python3 tools/ops.py reads preview --budget 8 --json
python3 tools/ops.py reads apply --budget 8 --lifetime "$LIFETIME" --revision "$REVISION" --reference "$REFERENCE" --json
python3 tools/ops.py reads preview --budget auto --json
python3 tools/ops.py reads reset --budget auto --lifetime "$LIFETIME" --revision "$REVISION" --reference "$REFERENCE" --json
python3 tools/ops.py reads close
```

Use a new preview to revert. Inspect the original reference after interruption. Confirm adoption at next admission before relying on a higher limit. Outstanding reads drain, charges remain. Closing delegation grants no trading/updater/private rights. [Decision rights](docs/architecture.md#decision-rights).

## Run the development release

Use the [installation prerequisites](#quick-install) and matching directory/project:

```sh
python3 tools/ops.py setup
python3 tools/ops.py start
python3 tools/ops.py status --json
```

### Protect the workspace and return

Use **Command Center → Halt sends → Confirm halted** before shutdown. The hold blocks new submissions including exits at admission and native handoff. A dispatch recorded before interruption remains uncertain until reconciled. Earlier orders may still fill. Review orders, pause supervision and reconcile obligations. Verify **halted** with **Check restriction**. From a halt, even **Resume sales only** lifts a restriction across the installation. Follow the installation controls above before any release. Never lift a restriction to resolve a lost reply.

On the protected host, `python3 tools/ops.py stop` reviews the target without stopping it. Read the scope and run the printed confirmation to stop the app, worker and database. An unverified handover blocks shutdown. Leaving the review retains the hold. Data stays in the project. If the app is down, open the saved private shortcut. Approve a restart only after checking the target and the recovery prompt. Check identity, supervision and outstanding orders before resuming. Sign-out alone leaves independently authorized work running.

**Settings** shows saved and effective table spacing. **Change history** shows the last saved change when available. Choose **Review previous values** or **Restore defaults for review** before saving a new revision. Older values without a retained source remain unverified. Operations refresh affects the visible display only. **Command Center → Inspect host** shows a short-lived host sample from the launcher. Reconnect for a new observation. The host interface cannot establish execution egress or trading eligibility.

In **Accounts**, select the verified account and inspect the timestamps in **Wallet statement**. Check current cash, commitments and positions. Choose **Wallet activity** under **Statement section**. Set a UTC interval of up to 31 days and choose **Review activity**. More than 512 versions require a shorter period. Check coverage before downloading. The JSON preserves exact source values. CSV cells use a text prefix. Feed subtotals exclude superseded entries. Each download rechecks signer activity. If it changed, review again. A fully matched opening and sale can show a realized result after fees. A complete cash-only ledger can show income after external flows. Keep both formats private.

With unchanged open positions, the period can also show the change in reported USDC cash and holdings after deposits and withdrawals. Use an unfiltered period ending at the latest cutoff. This requires a complete journal from the same grant, reconciled purchases and fees, and exact prices in the last second before each boundary. Markets with incomplete evidence still show their independent activity. Unreported balances, other instruments and other currencies remain outside this result. The marked download uses version 2 and includes one row per open holding in CSV.

In Accounts, expand **Execution, limit and fee evidence** on a reviewed order. An admission time bounds the local decision. The journal separately records when evidence arrived. Acceptance and settlement require their own receipts.

### Diagnose problems
 Diagnose with `docker compose ps`, `docker compose logs --tail 60 app` or `python3 tools/ops.py --help`. Set `NO_COLOR=1` for plain output. Verify the embedded revision and service identity; a working-copy build is unversioned. For monitoring see [diagnostics](docs/operations/monitoring.md).

For public wallet bookmarks, run `python3 tools/import_watch.py --file PATH` on the authorized tunnel with a local JSON object containing only `trading_wallet` and `label`. Match the suffix and use a new one-time owner code at the masked prompt. Verify the exact bookmark before retrying an unconfirmed write. The importer never retries a write.

## Shadow operator commands

Use `python3 tools/ops.py shadow --help` for syntax and review/status/export for actual IDs, authority, terms and revisions. The CLI emits JSON. Public activation requires a current review and starts with observation off.

```sh
python3 tools/ops.py shadow review "$DRAFT"
python3 tools/ops.py shadow activate "$DRAFT" "$REVISION" --review "$REVIEW"
python3 tools/ops.py shadow status "$RUN"
python3 tools/ops.py shadow pause "$RUN" --version "$CONTROL_VERSION"
python3 tools/ops.py shadow recover "$RUN"
python3 tools/ops.py shadow export "$RUN"
```

Recorded tape examples, for disposable projects only (synthetic fixture clock):

```sh
python3 tools/ops.py shadow start-replay --leader 0x1111111111111111111111111111111111111111 --budget 20 --entry 10 --policy hold_to_resolution --start-ms 1800000000000
python3 tools/ops.py shadow replay "$RUN" < tests/fixtures/shadow-cycle.json
python3 tools/ops.py shadow export "$RUN"
```

For shared Replay, match tape leaders to two saved revisions; preview named account and inspect members, cash, source and mode before using the returned review.

```sh
python3 tools/ops.py shadow joint start "$ACCOUNT" --draft "$DRAFT_A" "$REV_A" --draft "$DRAFT_B" "$REV_B" --cash 20.00 --start-ms 1800000000000 --preview < tape.json
python3 tools/ops.py shadow joint start "$ACCOUNT" --draft "$DRAFT_A" "$REV_A" --draft "$DRAFT_B" "$REV_B" --cash 20.00 --start-ms 1800000000000 --review "$REVIEW" < tape.json
python3 tools/ops.py shadow joint export "$ACCOUNT"
python3 tools/ops.py shadow joint step "$ACCOUNT" --version "$ACCOUNT_VERSION"
python3 tools/ops.py shadow joint export "$ACCOUNT"
python3 tools/ops.py shadow joint run "$ACCOUNT" --version "$NEXT_ACCOUNT_VERSION"
python3 tools/ops.py shadow joint export "$ACCOUNT" --from 2027-01-15 --through 2027-01-16
```

Use each revision/review/control version from its matching response, and the same UUID for the same creation retry; changed inputs require new UUID. `step` records a decision or settles a pending match. For held restored account inspect before `shadow joint release "$ACCOUNT" --version "$ACCOUNT_VERSION"`. After interruption inspect reservation; never advance an uncertain effect. Later-sale policy needs condition/outcome IDs for each trade and matching terminal evidence. [Input and journal semantics](docs/architecture.md#shadow-execution-and-reporting).

## Download and recover a workspace backup

[Operator and same-origin backup, checksum, limits and independent restore](docs/recovery.md#create-and-keep-a-recoverable-copy). Keep sensitive backups and receipts outside the repository. A Git revert cannot restore data or reverse external effects.

## Project references

[Requirements](POLYSIA_MASTER_PLAN.md) · [Current state](docs/project-state.md) · [Architecture](docs/architecture.md) · [Acceptance](docs/acceptance.md) · [Runtime](docs/technical-baseline.md) · [Engineering](POLYSIA_EXECUTION_SETUP.md)
