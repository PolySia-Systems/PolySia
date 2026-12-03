# Shared forward account owner interface

The UI candidate `2a94a8d66ed7b349d7f23e2387a8ffedbdd6c4d0` is based on `97657689d26fea3840a17502062df1392f1e927a`. The installed combined candidate `f1091da0fb20dbb6ee962bd015550146da4e7a0f` adds UI commits `ca9d461 4caba14 25cf690 2a94a8d` to backend `f87b7f0`. The qualified Helsinki image ID was `sha256:80d51e9ef6168bf4d67fc6cc57bb29e69cfdf843dacfcb296e05ac90f1210fbd`. The isolated project's health response showed Shadow mode, funded actions disabled, CPython 3.14.10, PostgreSQL 18.7, NautilusTrader 2.0.0rc10 and polymarket-client 0.21.0.

**Owner journey.** From Shadow runs, **Shared Shadow accounts** opens the React workspace. Two saved later-sale revisions, starting cash and the per-outcome limit define the new account. Creation, monitoring, entry permission for either strategy and releasing a restore hold are separate operator decisions. The detail page shows the current allocations, open or settling positions, costs, commitments, newest poll, recent decisions and a downloadable report. The saved URL survives reload. The file-based and recorded-source replay journeys remain at their existing URLs. The recent directory displays forward accounts among the backend's latest 50 shared workspaces.

**Acceptance evidence.** Five installed Chrome tests passed in 1.1 minutes. They covered creation, rejected cost limits with preserved inputs, a lost successful creation response followed by retry under the original ID, one member enabled while the other stayed paused, stopping and reopening, unavailable report recovery, two existing replay flows and stored input reuse. The restore hold, partial read, stale version and mismatched account tests used controlled responses. Full-page axe reported zero violations on the tested forward detail at 1366 and 390 CSS pixels. These observations cover the bounded G21–23, Q01, A02, A05 and A10 interface outcomes. Human feedback and independent acceptance remain open.

**Real public receipt.** Following the installed weekly leaderboard wallet `0x629c2844d5c0e36774a67fe10dcd43ca31a76c01`, the browser created account `40485542-3f64-4860-a6bf-dee8037f4572` with two stored policy 3 revisions. Both used the same public wallet, 10.00 USD strategy budgets, 2.02 USD entries, 25.00 USD shared cash and a 5.00 USD per-outcome cap. Monitoring was explicitly enabled with both members entry-paused. One real worker invocation returned the following records. [Desktop](../design/evidence/section-8-joint-forward-1366.png) and [phone](../design/evidence/section-8-joint-forward-390.png) capture the installed return visit after refreshing the report.

```json
{"in_flight":1,"polls":[],"subscriptions":1}
{"polls":[{"issues":{},"observed":0,"readers":1,"run":"40485542-3f64-4860-a6bf-dee8037f4572"}]}
{"new":0,"issues":{},"readers":{"0x629c2844d5c0e36774a67fe10dcd43ca31a76c01":{"rows":0,"error":null,"clipped":false,"received_ms":1796324416381}},"received_ms":1796324416416}
```

The account retained 25.00 USD and zero fees. The poll did not yield an eligible fill. This observation covers public reading and the UI receipt. Financial execution and deterministic policy evidence belong to their corresponding contracts. The operator then stopped monitoring. All three forward accounts in this disposable project reported monitoring off, both members paused, no pending commitment and zero reserved funds. The app and DB were stopped with volumes retained.

## Reproduction

From an immutable archive on Helsinki the installed commands were:

```sh
cd /tmp/polysia-s8-joint-ui/f1091da
tar -xzf /tmp/polysia-s8-joint-ui-verified.tar.gz
POLYSIA_PORT=19946 docker compose -p polysia-s8-joint-ui-qa build app
POLYSIA_PORT=19946 docker compose -p polysia-s8-joint-ui-qa up -d --wait app
curl -fsS http://127.0.0.1:19946/health
```

The database retained the same isolated project volume seeded using the test-only command below. The one-shot worker was invoked after enabling public monitoring only for the public receipt. The worker's final batch was drained before stopping monitoring.

```sh
POLYSIA_PORT=19946 docker compose -p polysia-s8-joint-ui-qa run --rm --no-deps -T -e POLYSIA_SHADOW_TEST_DB=1 -v "$PWD/tests:/app/tests:ro" app python -m tests.seed_joint_ui
POLYSIA_PORT=19946 docker compose -p polysia-s8-joint-ui-qa exec -T app python -m polysia.shadow worker
POLYSIA_PORT=19946 docker compose -p polysia-s8-joint-ui-qa stop app db
```

With the QA port forwarded to the Windows laptop, the browser suite ran in `tests/browser` under Node 26.14.0, npm 11.21.3, Playwright 1.65.2 and Google Chrome 158.0.8127.91.

```powershell
$env:POLYSIA_TEST_URL='http://127.0.0.1:19946'
$env:POLYSIA_TEST_PROJECT='polysia-s8-joint-ui-qa'
$env:POLYSIA_BROWSER_CHANNEL='chrome'
npm test -- joint-forward.spec.js joint-forward-recovery.spec.js joint-owner.spec.js joint-source.spec.js --reporter=list
```

A disconnected QA tunnel during the initial installation was recovered with SSH keepalives before the final suite. The exact combined build and identity guard were used for the reported five tests. No owner deployment or external account mutation occurred.
