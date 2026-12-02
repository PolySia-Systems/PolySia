# Cross-instrument public discovery

Base `746f67c8674527562a2552206285211b3b676cb4`; executor on `codex/discovery-coverage`. Master Plan 2.0 A01/A06/A07 and A15's compatible comparisons and adapter failure distinctions. Coordinator owns review and acceptance. Laptop development and isolated Helsinki public reads, no signing, paid ingestion or background collection. Checkpoint 30 minutes, investigation allowance 90 minutes. Stop after a rendered search, comparison and same-budget draft plus bounded real contract checks, or document the remaining dependency.

Reuse the official polymarket-client 0.21.0 Predictions cursor/standing and Gamma profile-search methods, the existing draft and Shadow policy, and the workspace design. The pinned SDK has no Perps leaderboard method. Use only its documented unauthenticated GET at https://api.perpetuals.polymarket.com/v1/info/leaderboard. Preserve source-specific window, rank, units, gaps and population. Compare only observed rows from one family, period and metric. Deeper instrument execution, performance claims and full historical collection are outside this packet.

Sources: [Predictions and Combos](https://docs.polymarket.com/api-reference/boards/get-the-trader-leaderboard), [Perps OpenAPI](https://docs.polymarket.com/api-spec/perps-openapi.json), [official SDK source](https://github.com/Polymarket/py-sdk).


## Executor observations, 2026-12-02

Code candidate `68d8efe547c43805659b43fb8d7e449daaed3d6e`. The app tree matches `08f30d5e9e11a6b9f63f9b43b875ec2c0d57aae8`. Prior installed candidate `a85dffbf7375dfe65f686f5f2f2813f9c2ed3588` was built from its Git archive in `/opt/polysia-discovery-qa/<revision>` with `POLYSIA_PORT=18774 docker compose -p polysia-discovery-qa up --build --wait -d app`. Health returned `ready=true, mode=shadow, live_enabled=false, python=3.14.10, database=18.7, schema=1`. Build config digest `sha256:db8bf4c747d2bd5a36484918c0b2812192a1f57a8a894a60e7b0fac8093e0370`. Last observed resources were the dedicated healthy app and database, with no worker in this namespace. Left available to the coordinator. No funded operation.

- **A01, A06, A07, partial.** Two Helsinki public reference reads succeeded. `curl -fSs --max-time 10 'https://data-api.polymarket.com/v2/leaderboard?category=combos&time_period=week&sort_by=PNL&limit=1'` returned rank 1, PnL 507275.51838906045, volume 0.0 and an opaque continuation. `curl -fSs --max-time 10 'https://api.perpetuals.polymarket.com/v1/info/leaderboard?window=week&sort_by=pnl&limit=2'` returned 2 entries, total 7018, timestamp 1796227839993, rank 1 PnL 71962.64165149421 and notional 368946.182554. The app deliberately hides Combos volume as a comparison metric.
- **A01, A06, partial.** `GET /api/explore-search?term=hydra` returned 12 addressable public Gamma profiles and a next-page cursor at the installed candidate. `GET /api/explore-board?family=predictions&period=month` supplied the first real wallet to `GET /api/explore-sample?address=<first-wallet>&budget=3.27&policy=hold`. Result showed 10 inspected activities, more available, book ask 0.519, depth 93.02 shares, minimum 5 shares, assumed minimum cost 2.620950, outcome “Insufficient evidence”. This public sample qualified one quoted minimum at one observation, with no historical profitability claim. The correction at `08f30d5` also applies the smaller of the total budget and the actual $5 draft entry cap.
- **A15, partial.** Final local tests distinguish incompatible/mismatched responses (502) from a temporary failure (503), and preserve a zero metric independently of an unranked standing. A separate raw urllib Predictions request for comparison from the app container returned HTTP 403. The denied request was not repeated. The three-way same-window raw metric reconciliation and sustained recovery/collection are unverified.
- **Browser, partial.** On the installed candidate, Playwright clicked the home-page Explore link and rendered the real board. The test stopped at `getByLabel("Period", {exact:true})`; its accessibility snapshot identified `combobox "Period"`. The test now uses that role. A second run encountered `net::ERR_CONNECTION_REFUSED` after the laptop tunnel disappeared. The remote service still reported healthy. Automatic command policy rejected a combined PowerShell command to start an SSH forward, run Playwright, and kill its own SSH process in `finally`, with only “blocked by policy” as the reason. The rejected operation was not retried. No completed live browser draft/persistence or final-image qualification is claimed.
- **Final local checks.** Laptop Windows x64, Codex CLI 0.147.0, CPython 3.14.10, psycopg 3.3.9, polymarket-client 0.21.0, Playwright Test 1.65.2, Edge. In the block below the original discovery suite passed five tests with the DB test skipped; all four added adapter/budget tests passed. The isolated browser test passed in 1.7 seconds (5.1 seconds total). Its local request fixtures exercise outage/recovery, deliberate scope reset, profile lookup, unranked versus zero values, narrow viewport and exact wallet/budget handoff to the draft request. Its screenshots are synthetic UI evidence and do not establish provider or database behavior. The test writes `offline-desktop.png` and `offline-narrow.png` under its Playwright output directory. The final candidate requires independent review.

```powershell
& "$env:TEMP/polysia-m1-py314/Scripts/python.exe" -m unittest discover -s tests -p test_discovery.py -v
& "$env:TEMP/polysia-m1-py314/Scripts/python.exe" -m unittest discover -s tests -p test_explore.py -v
python -X utf8 -m compileall -q polysia
node --check polysia/static/explore.js
git diff --check
cd tests/browser
npm ci --ignore-scripts --offline
$env:POLYSIA_BROWSER_CHANNEL='msedge'
npx playwright test explore-offline.spec.js
```

**Next check.** Review and install the final candidate on a disposable Helsinki namespace. With the normal operator-managed forwarding route already open to that namespace, run the following in `tests/browser`. Confirm profile pagination and equivalent source metrics on the same board/window separately. The installed browser test saves one private research draft to that namespace.

```powershell
$env:POLYSIA_TEST_URL='http://127.0.0.1:18774'
$env:POLYSIA_BROWSER_CHANNEL='msedge'
npx playwright test explore.spec.js
```
