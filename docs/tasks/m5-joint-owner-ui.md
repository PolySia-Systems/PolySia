# Owner controls for a two-strategy Shadow replay

This record preserves the scope and commands used for the revisions below. See the [subsequent review](../reviews/m5-joint-owner-ui.md) for its disposition and [project state](../project-state.md) for active assignments.

Base `2fe12e0`, integrated with protected main `12f91f7` on the isolated `codex/joint-owner-ui` branch. Executable candidate `ca1da20df7bdafa7c2acd66b0babdee6a451d958`. The finite outcome covers the owner UI portions of Q01, A05, A10, A14 and A16. The owner selects two saved v1 revisions, one amount of hypothetical starting cash, one UTC start and one local tape. Scope excludes venue access, live accounts, funded actions, multi-user access and broader economic claims. The coordinator and independent reviewer own acceptance.

## Behavior and evidence boundaries

The link in Shadow runs opens `/joint-shadow`. The page uses the existing PostgreSQL replay, schedule and Nautilus matching model. JSON uploads are limited to 64 recorded observations and 256 KiB. Read-only work and report access use the loopback workspace. Mutations use its same-origin POST controls. The input form preserves an in-flight replay UUID in session storage. A retried create after a lost response retrieves the original UUID. After acknowledgement, another explicit create makes an independent account even with identical inputs.

Each control compares the displayed state version under the existing replay row lock. A stale page cannot advance the already processed step. Playback requests one bounded step at a time and may stop between decisions. One spawned process per HTTP server performs pending matches with a single main thread; work uses nonblocking admission and a 45-second per-match ceiling. Expiry or a dead child leaves the database transaction authoritative, and further work requires a fresh view. Browser errors reread saved evidence when possible. A restored account requires explicit release. The details show each member's historical purchase cost, open shares, pending cash or settled payout, owner-specific fees, shared cash and remaining ask shares. Full replay JSON remains downloadable. No snapshot revaluation is implied.

## Qualification

Windows laptop, Codex CLI 0.147.0, Edge and Playwright 1.65.2. Helsinki Linux x86_64, CPython 3.14.10, PostgreSQL 18.7 and NautilusTrader 2.0.0rc10. Candidate archive directory `/opt/polysia-joint-owner-qa/ca1da20df7bdafa7c2acd66b0babdee6a451d958`, Compose project `polysia-joint-owner-qa`, HTTP loopback port 19889. Application image `sha256:f709d225e1d717ebcdd8b657a64e9fc071d9ee5c4ce7b264a1ac1e6ba10d8530`. The installed health response returned the executable commit above. The running service had zero restarts after the completed cases. Seeded fixtures use only synthetic data.

```sh
export POLYSIA_PROJECT=polysia-joint-owner-qa POLYSIA_PORT=19889
python3 tools/ops.py setup
docker compose up -d --wait app
docker compose run --rm --no-deps -T -e POLYSIA_SHADOW_TEST_DB=1 -v "$PWD/tests:/app/tests:ro" app python -m tests.seed_joint_ui
docker compose run --rm --no-deps -T -e POLYSIA_SHADOW_TEST_DB=1 -v "$PWD/tests:/app/tests:ro" app python -m unittest -v tests.test_joint_shadow tests.test_shadow_cycle
```

From `tests/browser` on the laptop, `npm ci --ignore-scripts --no-audit` and `npm test -- joint-owner.spec.js` ran with `POLYSIA_BROWSER_CHANNEL=msedge` and `POLYSIA_TEST_URL=http://127.0.0.1:19895` forwarded over SSH to the candidate. Both browser tests passed in 44.4 seconds. The 20 native model and independent Shadow cases passed in 8.480 seconds on `e01d241e9c53bb0f5747d1b5abf30563d1ea878e` with identical Python modules; the final correction changes browser rendering and retry bookkeeping only. Native raw log SHA-256 `970bb403a832905efb0f0aacba44f0d69472f321c23db374183b6b6ffb243a3e` under that earlier candidate's release directory.

- **A05/A10/A14:** The duplicate member and malformed tape failed, followed by a server-committed create with its response interrupted in the browser. Resubmission retrieved one account. A stale step was rejected. A member pause suppressed its pending buy, navigation/reload retained that pause and the peer bought four shares. Spendable cash was USD 2.02. Deliberately creating a second account with precisely the same acknowledged inputs produced a fresh UUID. Its two members filled four and one shares from one five-share ask at USD 0.50. Spendable cash was USD 1.515, fees USD 0.025 and reservation zero.
- **A16:** A final payout of one returned USD 4 and USD 1 to the two members, resulting in USD 6.515 shared cash. The zero-payout case returned zero for each member and ended with USD 1.515. The UI shows the asset, returned amount and historical purchase cost. No settled position remained labeled awaiting settlement. Raw JSON exports in the candidate directory are `6c5a58bc-1cc9-4d1e-b549-9810d0c90c96.json` (SHA-256 `ab528bd5dc39e3f0ac96a120798bc0ff0eb92185be5b7887b596ed8583d6e61f`) and `843eaa99-aebd-4b23-83e9-07c42ef21d10.json` (`fd3eeb936dcd27294b59d3df360ae08f181508d5f1d6bc0aa7fad1815c243c72`).
- **Q01:** The UI/UX Pro Max touch-target guidance and Impeccable rendered review informed page-local refinements. Mobile actions use 44-pixel targets, owner-specific amounts retain label/value pairs, identifiers are expandable, and inaccessible terminal actions are hidden. The inspected 390- and 1366-pixel screenshots are in the laptop `%LOCALAPPDATA%/PolySia/joint-owner-ui-ca1da20` directory. SHA-256 for `joint-finished-mobile.png` is `b7c8390a86d3f33e31d2992e96c9921c866b5519dfc59464a9a136740a41fd5f`; for `joint-shared-depth.png` it is `ec18cd4db1ee6c9941d5044358df72d29a825514e60f75f62e046e888ad55521`. No human usability or complete accessibility assessment was performed.

## Corrections and continuation

An in-process matcher passed a single buy but crashed the threaded web server when a later request created a new native engine on a different request thread. The host kernel recorded faults in the pinned native extension and the application exited 139. Isolating native execution corrected that failure. A first cold-process-per-match implementation incurred repeated startup overhead under shared-host load; the final implementation reuses one capped child.

Independent review of `e01d241e` found that a second deliberate identical launch reopened the old account and the UI confused historical purchase cost with an open position after payout. Those findings drove the final browser regressions. Independent verdict, trusted integration and any further cross-surface qualification are coordinator work. The dedicated QA database and raw synthetic evidence are retained. The screen implements recorded v1 replay only.
