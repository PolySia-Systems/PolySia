# PolySia

Self-hosted Polymarket research and strategy simulation with NautilusTrader. Explore Predictions, Combos and Perps; compare public wallets, save research and inactive drafts, and run Independent Shadow, Shared Forward or Recorded Replay.

**Research, simulated strategies and existing-account reads. Funded trading is disabled.**

## Quick Install

Start here for a new private workspace. **Ready** means the server is ready for a private connection. Confirm your first sign-in by matching the installation in the browser.

- **Linux server** — x86_64, systemd, root shell, Python 3.10+, Docker Engine with Compose, curl, GNU coreutils, grep, tar and an authenticated GitHub CLI. Reserve unused project storage and loopback ports 18765 and 18766. For existing data, use the [matching release and recovery tools](docs/recovery.md#match-the-release-before-recovery).
- **Windows laptop** — interactive PowerShell and OpenSSH (SSH and SCP) with a verified host and working key access. No checkout or GitHub login is needed on the laptop. The browser connects through a private tunnel. Keep the ports private.

### Choose the project before installation

Every installation starts in Shadow. The default project `polysia-dev` cannot select the Live profile. If the owner plans to seek separate approval for future trading, choose a dedicated, unused installation identity now. Export its name in `POLYSIA_PROJECT` before installing and keep the same project and ports for later commands. Changing the name selects different storage. Never relabel a development, test or recovery workspace for trading.

Use 1–41 lowercase letters, digits, hyphens or underscores, starting with a letter or digit. Live excludes the prefix `polysia-r-` and the name components `ci`, `qa`, `dev`, `restore`, `test`, `sample` and `recovery` separated by hyphens or underscores. A project name grants no authority. A future approved profile change requires **Operations → Halt Live** first and a separate owner decision to resume.

### Install an official release

The matching [installer](tools/install.sh) must be on `main` and an approved immutable [release](https://github.com/PolySia-Systems/PolySia/releases) must exist. If either is missing, stop here.

Both root and the update service need a [GitHub CLI](https://cli.github.com/) that supports `gh release verify`, `gh release verify-asset` and `gh auth status --active --no-refresh`. If a command or flag is missing, upgrade the CLI before retrying. The installer checks the active github.com account without prompting for a token.

On the **server**, copy this whole line from a trusted copy of this guide. It checks the installer against a pinned SHA-256. If the check fails, stop and check the current guide. For a different project or port, export `POLYSIA_PROJECT` and `POLYSIA_PORT` first. For workspace port 65535, also export a different `POLYSIA_MONITOR_PORT` such as 18800.

```sh
(f=$(mktemp) || exit 1; trap 'rm -f -- "$f"' EXIT; trap 'exit 129' HUP; trap 'echo "Interrupted  Repeat Quick Install when ready." >&2; exit 130' INT; trap 'exit 143' TERM; echo 'Running  Downloading the PolySia installer...' >&2; curl -qfs --max-time 30 --max-filesize 32768 https://raw.githubusercontent.com/PolySia-Systems/PolySia/main/tools/install.sh -o "$f" || { echo 'Failed  Check GitHub access and repeat Quick Install.' >&2; exit 1; }; printf '%s  %s\n' 43f4d9976da742deff1aee25f99b1745042bc88652f956a29e0c3edec5e71e33 "$f" | sha256sum --status -c - || { echo 'Failed  Installer checksum mismatch. Check the trusted guide.' >&2; exit 1; }; trap 'exit 130' INT; sh "$f")
```

The installer verifies the release and exact prebuilt image, starts Shadow under `/opt/polysia-dev/current` by default and enables update discovery. Only the owner can approve a release switch. Installation cannot authorize funded use or adopt a private installation.

**Read the result.** The five checks cover host and image, storage, private monitoring, app and worker, then HTTP and running images. Elapsed time covers these checks only. Release acquisition and updater work are separate. Missing monitoring images download while Grafana builds. Verified reuse skips that work.

The bootstrap prints plain text. In interactive UTF-8 terminals, only status symbols use color. When space permits, the live timer keeps one row free below it. After a resize, the current step prints periodic updates without clearing earlier output. Commands stay on separate lines even if the terminal wraps them. Redirected output is plain. Set `NO_COLOR=1` for plain terminal output.

- **Ready** — continue on the laptop. Check feed status and worker progress separately in Operations.
- **Partial, Failed or Interrupted** — check status from the selected directory if present. Keep the data and repair the reported issue first. For [monitoring](docs/operations/monitoring.md#collection-and-service-recovery) or another incomplete official install, export `POLYSIA_RELEASE_TAG` with the printed tag and repeat the original command with the same project and ports. Even 5/5 can precede an updater or completion record failure.
- **Already installed** — repeating the same release reads status only. Stopped services stay stopped. A verified local image is reused. Return through your saved shortcut.

## Connect and verify

1. On the **Windows laptop**, paste the complete PowerShell command printed by the server after **Ready**. Enter the independently verified SSH target (an alias or `user@host`, for example `root@192.0.2.10`). Establish trusted host-key and key access first if necessary. Use an alias for custom SSH configuration. The command retrieves only the matching launcher over SSH, checks its pinned SHA-256 and keeps it in your local PolySia folder. It refuses unknown hosts and changed files. On an unconfigured Windows default, it allows the verified local script with process-only RemoteSigned and restores the original policy afterward. Explicit execution policies and SSH verification remain enforced.
2. The browser and private connection window open. Compare the last eight workspace characters, then enter the two-minute owner code. **Stop if they differ.** Choose **New sign-in** if the code expires. Never share it.
3. After sign-in, confirm **Installation** shows the same eight characters. Choose **Hide code** and keep the private window open. Sign out in the browser, then choose **Disconnect**. Server work may continue. Next time, open the saved PolySia desktop shortcut.

The shortcut keeps the SSH target and installation identity, not credentials. If the shortcut is lost, the launcher changes, or a previous shortcut cannot be verified, use the same verified server connection command again. Never open an unrelated shortcut. In case of conflict, move that shortcut off the desktop before retrying. To print a fresh command on the server without starting services or issuing a code, run from the selected release:

```sh
python3 -B tools/ops.py connect
```

For custom installations use the original `POLYSIA_PROJECT` and `POLYSIA_PORT`. The command includes the correct installation, release path and workspace port automatically. Follow the [private monitoring guide](docs/operations/monitoring.md) for its separate loopback port. For private candidates, use a shell-safe absolute release directory: each segment starts with a letter, digit, underscore or hyphen and may also contain dots.

### Operator access

Through the verified tunnel, using the default ports:

1. Verify [health](http://127.0.0.1:18765/health): expected project, revision, readiness, Shadow mode and disabled Live. [Check both running images](docs/project-state.md#verify-an-authorized-installation) if uncertain.
2. Open the [workspace](http://127.0.0.1:18765/). Discovery compares public standings; Library retains evidence and notes; Settings owns preferences; Accounts manages connections and public watches; Builder manages drafts and Independent runs; Forward & Replay shares simulated budgets.
3. [Operations](http://127.0.0.1:18765/?tool=operations) shows service, reader, restrictions and recovery status. A saved draft starts no run. Inspect the original record after interruption before retrying.

On the protected installation console, `python3 tools/ops.py owner issue` gives one sign-in code. Use `python3 tools/ops.py owner revoke` to invalidate outstanding codes and workspace sessions. These commands do not change provider permissions or stop background work. Browser access ends on reload or after an hour. Use a fresh code before connecting an account.

### Advanced signing

On a separately approved installation using its verified selected release, select **Advanced: Prepare signing offer** and confirm only if you intend to open the private guide. Use the private prompt to enter the connected wallet, actions, market slug, outcome number, shared limits and duration. Compare the workspace, owner, wallet, instruments and ceilings. Enter the signing key only at the hidden prompt after confirming the wallet suffix. Check the offer and exact expiry in Builder and approve separately. If unavailable, check for an existing offer before asking the operator to verify the release and worker. Preparing an offer cannot place an order. Shadow remains the default.

## Other tasks

[Preview sample data](#preview-discovery) · [Test a private candidate](#install-a-qualified-candidate) · [Build from source](#build-a-development-release) · [Operate](#run-the-development-release) · [Recover](docs/recovery.md) · [Develop](AGENTS.md)

### Install a qualified candidate

First [choose the installation project](#choose-the-project-before-installation). The default `polysia-dev` stays in Shadow. Keep all qualification work in Shadow regardless of the project name.

For private qualification, use the trusted operator tools and the **original candidate and release-receipt ZIP files from the same successful CI run**. Obtain the receipt ZIP's SHA-256 independently from that run's artifact metadata, not from an unverified download. Select a candidate containing this install path. Choose a new release directory under an existing, operator-owned path that other users cannot modify. Use the shell-safe absolute path described under [Connect and verify](#connect-and-verify). The server prints the exact laptop command.

```sh
python3 tools/ops.py install --candidate candidate.zip release-receipt.zip sha256:RECEIPT_SHA256 "$HOME/polysia-release"
```

The command verifies the archives, selects the exact source and imports the tested application image before using the normal installation workflow. It never falls back to building the application. PostgreSQL and the private monitoring companion still use their pinned dependencies (the companion may assemble its own Grafana image). After an interruption, inspect status and fix the cause before repeating with the same project, ports, archives and directory. Verified partial setup resumes without removing product containers or data; an unverified or nonempty orphaned product volume, incomplete PostgreSQL data directory, different source or image is refused. Inspect a held installation rather than deleting its storage.

Enter the selected release directory for subsequent operator commands; continue with [Connect and verify](#connect-and-verify). This path does not publish a release or enable stable-channel updates or Live.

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

Open [Discovery](http://127.0.0.1:18785/) in a desktop browser. Select two traders and choose **Compare** to inspect their differences. This loopback preview requires no database, credentials or provider and cannot persist research or start searches. Stop with Ctrl+C; rebuild after UI changes. Use `--assets PATH` for extracted `/app/polysia/ui` assets. On a clean Linux host, with permission, add `--with-deps` to install browser system libraries.

For an isolated component check: `npm --prefix frontend run required -- selected components.spec.ts`. After edits run `python tools/check.py` from the root; [execution and CI](POLYSIA_EXECUTION_SETUP.md#edit-and-test-the-workspace) own qualification.

## Find and revisit a trader

- In Discovery, choose scope, sorting and comparison picks (up to three Predictions wallets). **/** filters locally. Escape clears. **Find a trader** searches public profiles and addresses. **Return to ranking** restores compatible saved picks.
- **Start with a budget** checks up to three new Predictions wallets with reported volume per page, across at most four pages. Confirm a total, an entry allowance and a holding preference. Review the original observation in Builder before refreshing. A sampled fit does not guarantee a fill.
- **Buyer research**: Standard, Advanced, All 17, Customize, Focus table, starred subset, original order and Data notes expose the observed sample and its limits. A dash means unavailable. Compare dates and terms; **Without best day** excludes each trader’s own best day from compatible 14 completed UTC days; not a new simulation. **Inspect matching days** aligns compatible dates.
- Review **Scope and limits** before a search; initial check covers up to 100 all-time and 100 weekly Predictions entries and 500 public trade records. “Outside” means absent from both observed lists, not the population. Search once or use bounded cycles, including optional outcomes/history. Inspect an interrupted search receipt; cap changes pause future work, resume is explicit, and retirement retains saved decisions and journals. Open existing checks without starting another search. For a local copy test, connect the [authorized recording source](docs/acceptance.md#automatic-copy-checks), choose ≥3 checks with spare attempts, select **Simulate copying with local recordings**, review per-run budget/entry/run limit and start. Outcomes and history also use public attempts; the worker continues after you leave.
- Use **Save research**, then **Check budget in Builder** and **Save budget evidence** to retain dated observations. Public samples alone cannot prove copy viability. [Selection and source semantics](docs/api/selection-review.md) · [Interaction requirements](docs/product-interaction-requirements.md).

## Account and public read decisions

Public wallet research requires no trading credentials. Use **Accounts → Check account access** and select a wallet to see its private readings. For a supported Deposit Wallet, verify the installation, obtain a fresh owner code and choose **Connect Polymarket account** on your own protected installation. The advanced private key can control funds. Never put it in search, a label, a hosted form or a support request. Choose 1 to 24 hours for local reads. The default is one hour. Disconnecting or restarting the app clears read access. PolySia checks an existing grant. It cannot register an account or create a missing grant. For an existing delegated signer, first verify its owner and use replacement. Check issuer, scope and expiry at Polymarket.

Check the full wallet, signer, network, permission, expiry and observation time after connecting. **Access details** lets you save a local name. The name never identifies the account for a command. You can still open **Accounts** from **Operations** if research is unavailable.

Cash, portfolio value and available funds answer different questions. If orders or restrictions time out, use **Check funds** again. A balance alone cannot establish spending power. **Open positions** and **Redeemable positions** show separate quantities from the same observation. If valuation fails, check the timestamp on verified positions and use **Check positions** to retry. Check incomplete or conflicting inventory at Polymarket before acting.

Order commitments cover the wallet. Signer trades may be narrower. Wallet activity can contain the same trades. Filter the current page or choose **Search older records** to check up to five more pages of that snapshot. Continue if the search is incomplete. Check corrections separately. Refresh after an interruption. Partial coverage cannot establish inactivity.

In Builder, save each strategy before choosing Live and **Check funding accounts**. Select the intended account and review each saved revision, weight, maximum and rounding remainder. For a manual plan choose **Review manual orders without a leader**. No saved strategy is required. Reviewing a plan grants no permission and sends no order. Choose Shadow to monitor a simulation.

Live opens a review. The installation starts in Shadow. Funded use remains unqualified and requires separate owner authorization. In Accounts check the profile, wallet and time remaining on your connection. In Builder select **Review Live permission for this wallet** only if you intend to use real funds. A healthy installation, connection and prepared signing scope still need your separate approval. Compare the wallet, instruments, actions, members, expiry, shared ceiling, per-order amount and fees. Decline an unexpected change.

If confirmation is interrupted, reopen the same plan and choose the original funding account. Compare the saved plan reference, members, fees and mandate. **Check and block any late confirmation** retrieves that request or permanently blocks it before a new review. A missing result cannot establish refusal. Check current controls in Accounts before continuing. A recovered receipt cannot restart a stopped strategy.

A saved edit affects future reviews. Automatic copy starts off. Select the saved leaders and any separate strategies in Builder. Check the shared ceiling, weights, exit rules, expiry and worker before confirming. Fresh signals can then trigger orders with the browser closed. Manual buys still need individual approval. An immediate buy caps spend and can receive more shares at a better price. Use fixed entries here. Strategies requiring an exact quantity need a different venue guarantee.

Check the wallet timestamp and the last complete check of all leaders separately. Even an empty scan advances coverage. A gap means some events may be missing. Review outstanding orders, pause new entries and arrange fresh permission before resuming. In the statement, Live and isolated identify the execution setting. Manual and copy identify the decision. An authenticated resting maker order can establish a source outside this immediate-order writer. Missing receipts leave origin unknown. Partial data or an unlinked reduction leaves the remaining split unresolved.

On return, inspect the last observation, skips, orders and fees under Accounts. **Cancel unsent buy** can withdraw only a local reservation. **Pause account increases** blocks new and queued entries while authorized exits can continue. Pausing a leader or strategy also suspends its exits. **Stop account** ends new decisions and withdraws all unsent instructions. A manual sale needs its own permission, a settled opening, the share quantity, a minimum price and a fee ceiling. Existing orders can fill and positions remain open. Check settlement and manage any remaining provider orders at Polymarket. Neither a worker restart nor a saved edit resumes automatic copy.

After read expiry or app restart, replace the expired connection with the same verified owner and wallet. Treat leader coverage during the interruption as unknown. Check outstanding orders and prior activity. After an owner pause or expiry, a new review requires settled orders, no blocking hold and a fresh signing offer. Confirm the new plan separately. Earlier purchases and fee commitments still count against the wallet limits. A new run can reduce only the earlier purchases listed in the confirmed transfer, up to their remaining settled quantities. A new read connection cannot send an old instruction. Recheck a delayed result by its original order, and leave unidentifiable sends held. A terminal stop stays in force. **Download statement page** checks the selected page, included funds, signer and connection again. If access or evidence changes, refresh the statement and review it again. Keep each page private. Page JSON v3 replaces `availableForDebits` with `cashAfterCommitments` and `nextBuyCeilingIncludingFees`. The first amount can remain positive when buys are halted or the instruction allowance is exhausted. A missing ceiling means capacity is unverified. Price, fees, depth and permission still require a fresh order review.

On returning to Accounts, check any warning before placing another order. **Check account access** opens details even if the original connection was removed. When the result is unknown, check the original order at the provider. Never send a replacement solely because a reply is missing.

Pause stops new local decisions in scope. Disconnect clears local access. Remove also clears local wallet history but preserves required financial receipts. None cancels an order or revokes the provider's grant. Manage provider permissions at Polymarket. Access ends on expiry or app restart. Use a new sign-in and replace expired access to read again. Keep unknown reservations until reconciled and follow [recovery](docs/recovery.md).

**Host operator · future authorized use only.** Keep the qualified release, explicit installation project and loopback port selected. Do not enable funded operation during qualification. Development, CI, QA, recovery and update environments must stay in Shadow.

1. After separate owner approval and provider and jurisdiction checks, run `python3 tools/ops.py status --json`. Match the dedicated project, release revision and healthy Shadow profile. Verify the installation suffix in the private workspace. Pause supervision, finish pending work and verify orders, reservations and custody. Settle positions and stop earlier scopes before changing profiles.
2. A fresh Shadow installation shows **No installation hold**. In **Operations**, choose **Halt Live** and verify **Live halted** before switching. This blocks exits too. Earlier orders can still fill. Keep the hold if any obligation is uncertain.
3. In the private host terminal use `python3 tools/ops.py execution profile live` and confirm the exact project and installation suffix. The switch recreates both services and ends sessions. **The halt remains in force.** Repeat the status check for the same project and release and the intended profile. Sign in again, match the installation suffix and check the worker and **Live halted** in Operations. Reconnect in Accounts for the shortest appropriate lifetime and recheck the wallet, signer, expiry and available funds.
4. The authorized signer prepares a temporary offer with `python3 tools/ops.py execution prepare --wallet WALLET --slug SLUG --outcome INDEX --asset ASSET --minutes MINUTES --maximum TOTAL --per-order DEBIT --fees FEES --entries COUNT --manual`. Amounts are in pUSD. Choose only authorized actions. Use `--automatic` for copied orders and `--reductions` for permitted exits. Add exact outcomes with `--also SLUG INDEX ASSET`. For a listed upcoming market, use `--when-open SLUG INDEX ASSET`. It must have a verified identity and fee schedule. Its orders wait for fresh open-market and book checks. Choose at most 16 outcomes, 128 instructions including sales, and 1,440 minutes within the current connection. All outcomes share these limits. Verify the displayed scope. Enter signing material only at the protected hidden prompt. The owner must still confirm the matching review in Builder.
5. Only when separately authorized to begin, the owner checks all accounts and mandates, then chooses **Operations → Review resume**. Choose **Keep hold** if anything is unresolved. **Confirm resume** lifts the installation hold across all accounts. Existing mandates may act on new signals immediately. Account stops, permissions and limits still apply.
6. Withhold approval if identity, eligibility, time, worker status or coverage is uncertain. **Stop account** ends new decisions. For a planned return, check fills and reservations and settle positions before stopping. If residual shares or unidentified sends remain, keep supervision available and verify custody. Disconnect the read account after reconciliation. Only a stopped, reconciled, flat ledger can return through the maintenance gate. Choose **Operations → Halt Live** and verify **Live halted**. Use `python3 tools/ops.py execution profile shadow` to end signing sessions. Verify healthy Shadow status before `python3 tools/ops.py stop` or maintenance. If control is lost, keep the halt and reconcile independently. Never resend an uncertain order. Disabling the profile cannot undo an effect.

Operations → Public reads shows the current installation ceiling. Only an authorized operator may apply a reviewed change for their own tab, using the displayed command on the verified host; the tab authorization expires after five minutes, while a saved limit applies installation-wide. From the matching installation, review both effective values and use the exact lifetime/revision/reference from the preview. Omission preserves a value; `auto` resets only the named override.

```sh
python3 tools/ops.py reads inspect --json
python3 tools/ops.py reads preview --budget 8 --json
python3 tools/ops.py reads apply --budget 8 --lifetime "$LIFETIME" --revision "$REVISION" --reference "$REFERENCE" --json
python3 tools/ops.py reads preview --budget auto --json
python3 tools/ops.py reads reset --budget auto --lifetime "$LIFETIME" --revision "$REVISION" --reference "$REFERENCE" --json
python3 tools/ops.py reads close
```

Use a new preview to revert. Inspect the original reference after interruption; confirm adoption at next admission before relying on a higher limit. Outstanding reads drain, charges remain. Closing delegation grants no trading/updater/private rights. [Decision rights](docs/architecture.md#decision-rights).

## Run the development release

Use the [installation prerequisites](#quick-install) and matching directory/project:

```sh
python3 tools/ops.py setup
python3 tools/ops.py start
python3 tools/ops.py status --json
```

### Protect the workspace and return

Use **Operations → Halt Live** before shutdown. The hold blocks new submissions including exits at admission and native handoff. A dispatch recorded before interruption remains uncertain until reconciled. Earlier orders may still fill. Review orders, pause supervision and reconcile obligations. **Pause entries everywhere** leaves separately authorized reductions available. **Review resume** removes only the installation hold. Never use it to resolve a lost reply.

On the protected host, `python3 tools/ops.py stop` reviews the target without stopping it. Read the scope and run the printed confirmation to stop the app, worker and database. An unverified handover blocks shutdown. Leaving the review retains the hold. Data stays in the project. If the app is down, open the saved private shortcut. Approve a restart only after checking the target and the recovery prompt. Check identity, supervision and outstanding orders before resuming. Sign-out alone leaves independently authorized work running.

**Settings → Advanced** shows saved and shipped defaults, the active appearance and each setting’s last recorded revision. Older values without a retained source remain unverified. Review the previous defaults before saving a new revision. The display download omits accounts, money and credentials. Operations refresh affects the visible display only. **Operations → Private host details** shows a short-lived host sample from the launcher. Reconnect for a new observation. The host interface does not establish execution egress or trading eligibility.

The signed-in overview shows a dated local snapshot. Select **Account access** to check current cash, commitments and positions. Under **Account statement → Wallet activity**, open **Review and download an activity period**. Choose a UTC interval of up to 31 days. More than 512 versions requires a shorter period. Check coverage before downloading. The JSON preserves exact source values. CSV cells use a text prefix. Feed subtotals exclude superseded entries. Each download rechecks signer activity. If it changed, review again. A fully matched opening and sale can show a realized result after fees. A complete cash-only ledger can show income after external flows. Keep both formats private.

With unchanged open positions, the period can also show the change in reported USDC cash and holdings after deposits and withdrawals. Use an unfiltered period ending at the latest cutoff. This requires a complete journal from the same grant, reconciled purchases and fees, and exact prices in the last second before each boundary. Markets with incomplete evidence still show their independent activity. Unreported balances, other instruments and other currencies remain outside this result. The marked download uses version 2 and includes one row per open holding in CSV.

In Accounts, expand **Decision timing and price** on a reviewed order. An admission time bounds the local decision. The journal separately records when evidence arrived. Acceptance and settlement require their own receipts.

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
