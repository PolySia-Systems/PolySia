# Watched wallet workspace

This record preserves the scope and commands used for the revisions below. See the [subsequent review](../reviews/workspace-migration.md) for its disposition and [project state](../project-state.md) for active assignments.

Base `fe7455755cbea9c8351ffe303d61defa86ed6312`. Executor owns Wallets and the Saved rank entry. Due for this slice are A01, A06, A09, A10, A19 and Q01. Use the existing API, generated guards and recorded public 15 + 15 position receipts. Keep Discovery's saved selections, draft editor and run controls: they have one owner and are distinct from the read-only rank comparison. One React workspace must serve Wallets and rank review through the usual links, including after an asset or provider failure. Required behaviors include lookup without writes, intentional save/rename/remove, returning selection, verified wallet identity, timestamped partial values, scoped pagination, keyboard recovery, accurate comparison and retained selection across reload.

Develop in `codex/wallet-saved-modern`. Qualify the immutable build in the Helsinki Shadow project `polysia-wallet-modern` on 19925. Use browser journeys on 320/390/1366-pixel viewports and inspect realistic values. Keep the owner app separate. Stop at a reviewable candidate with raw results. Initial checkpoint 30 minutes and investigation allowance 90 minutes. Independent acceptance belongs to the reviewer.

The existing Wallets HTML, lookup script, position renderer and custom element ship two render paths; wallet lookup silently changes owner when its disclosure opens early. The positions controller and top-level account rendering depend on DOM replacement. The replacement reuses the established wallet lookup, generated position schema, Query client and navigation. The Saved rank page already has one comparison renderer; its source workspace also offers unique draft and simulation operations. Compare the public values and their observation times, preserve exact decimals, and distinguish public observations from authority throughout.

## Candidate and installed evidence

The executor acknowledged the owning migration contract at `fcb8bd0119d407205754a5109d48f89ad287ad25` before qualifying the installed work. The product commit is `3b70ebc98b42eed7c0e687c4819f4055fc759ea0` on `codex/wallet-saved-modern`. Helsinki ran image `sha256:2c3dd8d1d8ca833310c64c46caf400bef239f7e21ad897bb4ce8c32b86682088`, CPython 3.14.10, PostgreSQL 18.7/schema 1, NautilusTrader 2.0.0rc10 and polymarket-client 0.21.0. Health reported the exact candidate, Shadow and live disabled. Only db and app ran in this qualification project. Windows Edge 158.0.4370.45, Playwright 1.65.2, Node 26.14.0 and npm 11.21.3 were used on the laptop.

| Due area | Executor observations |
| --- | --- |
| A01, A06, A09, A19 | With the unrelated public sample from the previous paging qualification, lookup and use prefilled the trading address. The directory remained empty until Save. Reload recovered the bookmark. The first page rendered 15 rows. The next keyboard action returned HTTP 200 and rendered the response's 15 asset IDs in order, all different from the first page. The second observation was 2026-12-03T13:24:24.425203+00:00. The sample was removed. The observation can change as the public holdings change. |
| A10, A19 | Controlled browser cases passed wrong account, wrong currency, malformed position, continuation expiry, overlapping selection/save/load, fresh versus obsolete overview and interrupted refresh. Earlier matching evidence retained its time and stale label. A stale lookup could not prefill a wallet. A blocked module exposed a working reload link and recovery sent zero mutations. Both former wallet script URLs returned HTTP 404. The former route query returned the same 612-byte application shell as the canonical route. |
| A09, A10 | Saved rank opened from the Saved workspace by keyboard. An actual browser offline transition retained the last comparison and showed its status. A confirmed missing selection on reconnect cleared the previous evidence with an explanation. The installed backend passed persistence for selection, draft and run across retry. The saved workspace keeps its distinct draft and run controls. |
| Q01 | Review of the first renders found the same heading for the watchlist aggregate and the selected value, and lengthy inline ISO timestamps competed with the amount. The candidate separates the two claims and puts the selected USDC amount, observation time and access scope on their own lines. Desktop pairs the selected wallet with the bookmarks and aligns exact quantities; narrow rows keep each market's shares and value together. Keyboard page changes focus the page heading. Tested WCAG A/AA axe scans and overflow assertions passed at the widths specified in the suites. [390-pixel public page](../design/evidence/watched-workspace-mobile.png) and [1366-pixel partial report](../design/evidence/watched-workspace-desktop.png). |
| G00, A18 | Account HTML, both former scripts and the custom-element view are removed. A single bundled React root mounts Wallets, Saved rank or Operations. The JSON Schema guards validate the wallet list, mutation receipts, lookup, position value, aggregate and page. Rank and Wallets share one boot/recovery shell. Release fallback is documented in the owning architecture; production resources and recovery data were outside this packet. |

The initial installed browser run passed 12 of 16. Three old substring matches also selected the new empty-state explanation and the fourth expected a detail selector after removal. The next installed run passed 17 of 18, exposing a blank status after a confirmed missing rank. The final run passed all 19 in 59.9 seconds with no skipped, flaky or unexpected cases. The installed Python run passed all 18 cases in 1.734 seconds. The browser suite includes two explicitly tagged public-provider cases. The other cases use controlled network responses in the installed app. Human usability, assistive-technology testing and the independent review are separate.

### Reproduce

On Helsinki, the predefined Docker subnets were exhausted. Route and Docker network inspection showed the scoped 10.245.25.0/28 subnet free. The local qualification override `/opt/polysia-wallet-modern/network.yaml` defined this subnet at `networks.default.ipam.config[0].subnet`. No global configuration or other project was modified. Use an unused subnet for a new project.

```powershell
$rev = '3b70ebc98b42eed7c0e687c4819f4055fc759ea0'
git archive --format=tar.gz -o ../wallet-modern-$rev.tgz $rev
scp ../wallet-modern-$rev.tgz Hetzner-Finland-Helsinki-01:/opt/polysia-wallet-modern/
ssh -nNT -o BatchMode=yes -o ExitOnForwardFailure=yes -o ServerAliveInterval=20 -o ServerAliveCountMax=3 -L 127.0.0.1:19925:127.0.0.1:19925 Hetzner-Finland-Helsinki-01
```

```sh
rev=3b70ebc98b42eed7c0e687c4819f4055fc759ea0
cd /opt/polysia-wallet-modern
mkdir -p "$rev" && tar -xzf "wallet-modern-$rev.tgz" -C "$rev" && cd "$rev"
POLYSIA_PORT=19925 docker compose -p polysia-wallet-modern -f compose.yaml -f ../network.yaml up -d --build --wait db app
curl -fsS http://127.0.0.1:19925/health
docker inspect polysia-wallet-modern-app-1 --format '{{.Image}}'
docker compose -p polysia-wallet-modern -f compose.yaml -f ../network.yaml run --rm --no-deps -T -e POLYSIA_TEST_DATABASE=1 -v "$PWD/tests:/app/tests:ro" app python -m unittest -q tests.test_wallet_positions tests.test_watch_overview tests.test_wallet_identity tests.test_selection_review
```

```powershell
npm.cmd ci --prefix frontend --ignore-scripts --no-audit
npm.cmd run build --prefix frontend
cd tests/browser
npm.cmd ci --ignore-scripts --no-audit
$env:POLYSIA_TEST_URL='http://127.0.0.1:19925'
$env:POLYSIA_BROWSER_CHANNEL='msedge'
npm.cmd test -- accounts.spec.js wallet-positions.spec.js watch-overview.spec.js wallet-lookup.spec.js selection-rank.spec.js --reporter=list,json
```

The browser JSON reporter attaches the public page counts, distinct ID count, first asset on each page and second-page observed time to the returning-viewer case. Raw build log `/opt/polysia-wallet-modern/3b70ebc98b42eed7c0e687c4819f4055fc759ea0/build.log` and local full browser list/JSON `$env:TEMP/wallet-modern-full-run.log` were retained for the coordinator. Next action is fresh review on the combined product revision.
