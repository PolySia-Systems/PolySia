# Versioned strategy builder qualification

The Section 8 G21–23 builder candidate is `bc50146eb8e0d4c7f6a88a949222e967c599bac6` on `codex/s8-builder`, based on `5facd7041c0debfff1bb4a2c2428dae4725c83c6`. The UI uses one inline React/strict TypeScript editor for the leaderboard selection, saved selection, persisted draft and independent duplicate. Explore retains its same-budget handoff through Saved workspace. The editor sends explicit policy 1 or 3 for each preview and save. Starting Shadow uses the saved ID and revision. The run report distinguishes the later-sale rule from attributed source-sale reduction. Account state, execution and numerical policy evaluation are backend-owned.

## Exact installation

Laptop Windows, Node 26.14.0, npm 11.21.3, Google Chrome 158.0.8127.91 and Playwright 1.65.2. The tested Helsinki build is `1ff9039c8be5416e66309de9de44b40edafb93af`, based on strategy backend `cdc016deb2b0770fce1a145ffe46dc15c92461af`, accepted run history `9a55a4e178a91956d43d6b0159d684e55f95c3c5` and the builder stack. The combined build preserves the backend policy 3 replay supersession and CLI policy reporting and the paged run directory. The PostgreSQL 18.7 server, schema 2, CPython 3.14.10, NautilusTrader 2.0.0rc10 and polymarket-client 0.21.0 were reported ready by `/health`. Docker image ID `sha256:1894725c5441d0da1e8e24b22eafcb491d8845e36246f4bab07a5ed2b0e897e4`. Project `polysia-s8-builder-qa` ran only app and DB. The health response identified Shadow mode and `live_enabled: false`.

The exact product changes on the assigned base are the five commits `8bbb5ce 834e9ee a620dc1 8b9b778 bc50146`. The following were run from their indicated directories. The two workstation archives used to diagnose earlier revisions are superseded by this frozen build.

```powershell
# Laptop worktree
npm ci --ignore-scripts --no-audit --no-fund --prefix frontend
npm run build --prefix frontend
npm ci --ignore-scripts --no-audit --no-fund --prefix tests/browser
# Combined disposable worktree
git archive --format=tar.gz --output "$env:TEMP/polysia-s8-builder-deploy-freeze.tar.gz" 1ff9039
scp -q "$env:TEMP/polysia-s8-builder-deploy-freeze.tar.gz" Hetzner-Finland-Helsinki-01:/tmp/polysia-s8-builder-deploy-freeze.tar.gz
```

```sh
# Helsinki
mkdir -p /tmp/polysia-s8-builder/1ff9039
cd /tmp/polysia-s8-builder/1ff9039
tar -xzf /tmp/polysia-s8-builder-deploy-freeze.tar.gz
POLYSIA_PORT=19946 docker compose -p polysia-s8-builder-qa build app
POLYSIA_PORT=19946 docker compose -p polysia-s8-builder-qa up -d --wait app
curl -fsS http://127.0.0.1:19946/health
```

```powershell
# After forwarding the loopback QA port to the laptop, in tests/browser
$env:POLYSIA_TEST_URL='http://127.0.0.1:19946'
$env:POLYSIA_TEST_PROJECT='polysia-s8-builder-qa'
$env:POLYSIA_BROWSER_CHANNEL='chrome'
npm test -- strategy-builder.spec.js editor-integrity.spec.js workspace.spec.js explore.spec.js shadow.spec.js --reporter=list
```

## Due criteria and limits

- A02. Real public leaderboard selection, two exit choices, server preview, durable save/reopen, different-ID duplicate with independent rule and revision-specific manual Shadow activation. The v3 test compares the run export's draft ID, budget, entry, policy and unsupervised state to the saved definition. Existing checks also exercise pause/resume and the same-budget Explore handoff.
- Q01 and A10. Desktop and narrow inspection, module startup and selection identity, keyboard focus on open/close, stale-preview timestamp, disabled save until successful revalidation, explicit retry, stale save A to B, unsupported saved policy and contradictory save receipt. Automated axe is scoped to the builder. The outage and contradictory policy cases use controlled HTTP responses. The selection, draft, duplicate and activation journey uses the installed application, public provider and real isolated PostgreSQL store.
- The builder begins with one leader and a simulated account. The installed policy text describes first eligible purchase per outcome, fixed budget, eligibility and limits. Economic performance, native fill results, complete Section 8, funded permission and human usability require their own evidence. Independent judgment belongs to the reviewer.

## Observed result

All nine installed Chrome tests passed in 2.0 minutes on the frozen build. The first combined run found a test locator that did not match a nested budget label. The corrected locator passed and the final run repeated all nine. A UTF-8 punctuation issue found during diff inspection was corrected before the final build. Axe reported zero violations within the editor at 1366 and 390 pixels for the public saved draft and at 1366, 390 and 320 pixels for the controlled outage. The [desktop](../design/evidence/section-8-builder-1366.png) and [phone](../design/evidence/section-8-builder-390.png) captures show the actual saved trader, selected rule, budget, last accepted revision and Shadow action.

The final export returned draft `301a1285-db4d-4b3a-8c90-c91126f5aa06` revision 1, run `0f83116d-7633-42cb-b15b-d16cd14b2761`, policy 3, starting cash and budget `84.50`, fixed entry `4.25`, and `supervised=false`. The independent copy `afa6c077-2795-4a72-8a76-3eae379658bf` stored policy 1. No worker was started. Tests used dummy HTTP responses only in the explicit outage, stale-save and invalid-receipt cases. The build, public journeys and export used isolated Helsinki services. The task branch does not install an owner release. The project's 19946 app and database were stopped after qualification. Run the exact suite against the coordinator's integrated candidate and route the result to independent review. Owner feedback is pending.
