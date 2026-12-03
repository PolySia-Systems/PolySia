# Saved wallet position pages

Base `40fa8a5ea5ad7dff489d8aee8c151aa3edb1c765`. The executor owns the saved public Predictions wallet's position navigation. A01/A06/A09/A10/Q01/A19 apply only to this view-only journey. The coordinator owns integration and independent review. Use laptop implementation, isolated Helsinki Shadow project `polysia-position-pages-qa` on 19922, an initial 30-minute checkpoint and a 90-minute investigation allowance. Stop on a reviewable, exercised candidate or a recorded material blocker.

At base, a saved weekly leaderboard wallet returned 15 rows in installed Edge and zero next-position controls. The view said “Showing the first 15 open positions.” The backend reduced the SDK cursor to a boolean. In a separate credential-free container the installed polymarket-client 0.21.0 `AsyncPublicClient.list_positions(user=address, status="OPEN", page_size=15)` produced a first page and `query.from_cursor(first.next_cursor).first_page()` produced a different second page, 15 rows each. The method documents that cursor replay uses the page size stored in that cursor. Reuse this paginator and the existing bounded public-read cache. Accept only recently issued continuations for the same saved identity. The monetary values and share counts come from SDK Decimals.

Acceptance requires actual navigation on the installed build, exact and labelled page evidence, keyboard and narrow/desktop observations, interruption and recovery, rejection of mismatched evidence, and isolation across wallet switches and removed bookmarks. Authenticated account access, trading and changes to account aggregates are outside this slice.

## Installed observations

The candidate includes the protected automatic-selection correction and the project records at `822358c8ad49c369ed8929b41c8ecfcfe3d7ba20`. Application revision `125a45fa58ce1e8d0ad5e7c93220e7c7420b0018` was built from its Git archive and loaded in the isolated Helsinki project. The running image ID was `sha256:7faccbd45817a4961b7ac4a148bd5d5a5081ab4eb3a1e4d167f8e2590b8d5f34`. Health reported CPython 3.14.10, PostgreSQL 18.7, schema 1, NautilusTrader 2.0.0rc10, polymarket-client 0.21.0, Shadow and live disabled. Windows Edge 158.0.4370.45 reached the app over the loopback SSH tunnel.

| Criteria | Observed journey and evidence |
| --- | --- |
| A01, A06, A09 | The executor saved unrelated weekly-board trading wallet `0x629c2844d5c0e36774a67fe10dcd43ca31a76c01` in the disposable database. Reloading Wallets restored the bookmark. Keyboard activation of **Next positions** made one continuation request. Two HTTP 200 receipts held 15 rows each. All 15 asset IDs on the second page differed from the first. Observations were fresh at 2026-12-03 11:29:58.592643 UTC and 11:30:00.061535 UTC. The first assets were `64542405206668347308218164066202152320154349704973005486915356371858338170069` and `83573484365758692463870253734543650613326434360472729289583445922017282050662`. Both receipts offered another page. |
| A10, A19 | Fourteen installed backend cases passed in 1.658 seconds. The provider-rejection regression uses the real bounded read cache with controlled SDK responses. A rejected token is discarded, a restart during an outage cannot return its issuing receipt, and the next successful first page issues a working replacement. Another wallet's receipt and a newer cursor survive. A bookmark removed during an initial or continuation read produces a 404. Invalid wallet, lifecycle, duplicate asset, page length and non-finite amount fixtures fail closed. |
| Q01, A10 | The desktop view gives market names and exact quantities separate columns. The narrow view places the quantity below the name. The new page heading receives keyboard focus after Next. The two captures show the unrelated public sample on the second page. [390-pixel render](../design/evidence/wallet-positions-mobile.png) · [1366-pixel render](../design/evidence/wallet-positions-desktop.png) |

The provider's OPEN filter includes holdings with a REDEEMABLE row status. An early candidate incorrectly rejected a real 15-row page containing one such holding. The corrected view labels it. Polymarket documents the default 0.1-share minimum, active/non-archived markets and descending current-value order. Each page carries its own observation time. Asset IDs remain stable across pages, but a changing book can repeat a position. No portfolio totals are derived from pages. [Official API, /v2/positions](https://data-api.polymarket.com/v2/openapi.json) · [SDK release](https://pypi.org/project/polymarket-client/0.21.0/) · [Response schema](../../frontend/contracts/wallet-position-page-v1.schema.json)

The final installed browser run passed 16 tests in 1.3 minutes. Controlled tests covered React, explicit classic and a blocked module, exact share/USDC rendering, stale-page retry, an overlapping asset on two different source pages, malformed receipts, an expired cursor and a late continuation after a wallet switch. The page-wide axe scan found zero tested A/AA violations at 320, 390 and 1366 pixels, with no document overflow. An earlier browser run failed when the SSH tunnel closed. Re-establishing the tunnel and checking the installed revision preceded the recorded runs. The required [Repository check](https://github.com/PolySia-Systems/PolySia/actions/runs/47096256578/job/144217899496) passed on the application revision in 3m14s.

## Reproduction

Use the isolated project and a free local tunnel. The following commands show the exact archive/build and focused tests. The Git archive embeds the revision in the runtime. No owner environment or signing credentials are required.

```powershell
$rev = '125a45fa58ce1e8d0ad5e7c93220e7c7420b0018'
git archive --format=tar.gz -o ../position-pages-$rev.tgz $rev
scp ../position-pages-$rev.tgz Hetzner-Finland-Helsinki-01:/opt/polysia-position-pages-qa/
ssh -nNT -o BatchMode=yes -o ExitOnForwardFailure=yes -L 127.0.0.1:19922:127.0.0.1:19922 Hetzner-Finland-Helsinki-01
```

```sh
rev=125a45fa58ce1e8d0ad5e7c93220e7c7420b0018
cd /opt/polysia-position-pages-qa
mkdir -p "$rev" && tar -xzf "position-pages-$rev.tgz" -C "$rev" && cd "$rev"
test "$(cat polysia/release.txt)" = "$rev"
POLYSIA_PORT=19922 docker compose -p polysia-position-pages-qa up --build -d db app
docker compose -p polysia-position-pages-qa run --rm --no-deps -T -e POLYSIA_TEST_DATABASE=1 \
  -v "$PWD/tests:/app/tests:ro" app python -m unittest -v tests.test_wallet_positions tests.test_watch_overview tests.test_wallet_identity
docker inspect polysia-position-pages-qa-app-1 --format '{{.Image}}'
```

```powershell
cd tests/browser
npm ci --ignore-scripts --no-audit
$env:POLYSIA_TEST_URL = 'http://127.0.0.1:19922'
$env:POLYSIA_BROWSER_CHANNEL = 'msedge'
npm test -- wallet-positions.spec.js watch-overview.spec.js wallet-lookup.spec.js accounts.spec.js
```

In the installed app, add the public sample using **Add or rename a wallet**, reload, select the bookmark and use **Next positions**. Inspect the two HTTP receipts and compare `items[].asset_id`. Live observations and the order of markets can change. For controlled recovery and UI evidence, the browser suite uses fixture responses against the installed page. Automated accessibility evidence covers the tested rules and widths. Human usability and assistive-technology validation remain open.
