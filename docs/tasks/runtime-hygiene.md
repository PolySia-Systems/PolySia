# Runtime and repository hygiene

The runtime executor owns F03, F04, F07, F08, F10, F11, F13, F18 and F19. The coordinator owns independent qualification and protected integration. This packet began at `58e9bff` and was rebased onto protected main `442a7fd` for delivery. It covers the affected portions of G00, Q02, A09, A12, A17 and A19. Those acceptance rows retain their existing scope. The 30-minute checkpoint and 90-minute cumulative investigation allowance apply. The delivery stop is a tested draft and review handoff.

## Observed results

| Finding | Evidence and disposition |
| --- | --- |
| F03 · Account access | `9ba1b53` retired the detached Windows key observer, its write path and its exclusive tests. An active-source reference search found only links to the historical qualification and the account decision. The intended account continues through the public Wallets interface, with wallet identity and position tests in the installed suite. A09 private order reading and revocation remain unverified pending an appropriate provider grant. [Account decision](m3-account.md#existing-account-authorization) |
| F04, F07 · Readiness | On Helsinki the base reported HTTP 200 on `/health` when either the wallet table or the workspace CSS bundle was missing. `6f43565` reported HTTP 503 with `schema_missing` / `watched_wallets` and `frontend_incomplete` / `ui/workspace-*.css` respectively. Operations also returned 503 for the missing bundle. Health and Operations recovered to HTTP 200 after restoration. The installed tests also rejected an incompatible column type. |
| F08 · Provenance | The same installed image reported CPython 3.14.10, PostgreSQL 18.7, NautilusTrader 2.0.0rc10 and polymarket-client 0.21.0. New Shadow and joint replay receipts used the installed distribution metadata. The baseline and candidate exports of the same single and joint runs were byte-identical with SHA-256 `6531b8c117b95aa8a5d880b8cf3e83eae847b7b52f31d4be56d81798a7641056`. The targeted archive, Shadow and joint suite passed 35 tests. |
| F10, F11 · HTTP ownership | `d1b42e7` routed JSON independently of pages and assets and shared the HTTP error and duplicate-field rules. The locked suite passed 70 tests. Nine real HTTP comparisons covered five successful local reads, unknown route, repeated query field, cross-origin rejection and a same-origin request with no staged release. Statuses, success key sets and error messages matched the prior implementation. The comparison JSON from each side had SHA-256 `a9f94bf700b86ae5ae6ccc7c958b093683507f89b7d03f52694e2c64cbf99f1f`. [Contracts and producers](../architecture.md#workspace-api-contracts) |
| F13 · Required CI | `f634650` ran Python discovery in the locked image with network disabled and PostgreSQL on its Unix socket. It found 70 tests, all passing without skips. A newly added failing file was discovered automatically and the step exited nonzero with 71 tests and one failure. On the rebased image an unreadable test mount failed with exit 1 and an empty readable mount failed with exit 5. The GitHub protected branch requires the strict `Repository check` status. Discovery intentionally follows the repository's `test*.py` convention. |
| F18, F19 · Installed tooling and configuration | `0519d61` recorded the hashes and observed scope of the existing Addy, UI/UX Pro Max and Impeccable packages. The laptop instruction hashes matched all four recorded entries. Git ignored local `.env` files and the secrets directory. Third-party notices remain for served dependencies. The project configuration retained the protected Sol routing from #36 after rebase. [Capability lock](../capabilities.lock.json) |

## Rebased execution and evidence retention

Git range-diff identified all five implementation patches as equivalent after rebasing. The shared Shadow test module retained both the installed-provenance case and the #35 coverage assertions. Helsinki ran the Git archive of `f3e71520b9f1fb45c3c7c4259c00718fe954823d`. Its status identified that exact revision in Shadow mode on schema 1 with live execution disabled. The workflow's discovery step passed 71 tests without skips, including the added #35 coverage case. The same nine HTTP observations matched `d1b42e7`. This was executor qualification. The draft's required CI and a fresh independent practical review gate integration.

This was an isolated Helsinki exercise. Reproduce in a disposable nontrading namespace using the matching source revision and free loopback ports.

| Directory under the operator home | Primary raw evidence |
| --- | --- |
| `polysia-qa-hygiene-baseline-58e9bff` | `baseline.sh`, `history.py`, `old-receipts.json` |
| `polysia-qa-hygiene-candidate-6f43565` | `candidate.sh`, `qualification.log`, `old-receipts-after.json` |
| `polysia-qa-hygiene-ci-f634650` | `qualify.sh`, `discovery-pass.log`, `discovery-negative.log` |
| `polysia-qa-hygiene-api-d1b42e7` | `qualify.sh`, `routes.py`, `before.json`, `after.json`, `discovery-pass.log` |
| `polysia-qa-hygiene-rebase-f3e7152` | `qualify.sh`, `status.json`, `routes.json`, `discovery-pass.log`, `discovery-unreadable.log`, `discovery-empty.log`, `cleanup.log` |

The isolated `polysia-hygiene-base` and `polysia-hygiene-run` Compose projects used loopback ports 18842 and 18843. Cleanup removed the projects' synthetic containers, volumes, networks and local image tags and checked for closed listeners.

## Readiness correction after independent review

The independent practical review of `0189b9b` found two remaining F04/F07 failures. The checkout first merged protected main `f018c28` at `fc1f72fd6208653371db8b09f8aa6d0d6d8f364b`, retaining both the React run directory and the shared HTTP routing contract. The three new readiness regressions produced eight assertion failures against that baseline. With the installed CSS at mode `000` and the HTTP service running as UID 65534, `/health` and `/operations` returned 200 and a request for the bundle got an empty reply. Dropping the address uniqueness constraint of `watched_wallets` left health at 200 while the real same-origin wallet save returned 503. Removing the composite observation key also left readiness true.

The correction at `4fcd14f74a14c513591440891d7a641188b81c89` uses the real asset read path for readiness and serving. It checks read access for the service identity and serves a 503 without caching when the requested asset is unavailable. The database probe checks the PostgreSQL catalog for the immediate, non-null unique keys used by installed workspace queries. It accepts equivalent valid index definitions with different names, reordered composite keys and included payload columns. The probe recognizes partial, expression, invalid and deferrable indexes as insufficient for the relevant query contracts. The probe performs no workspace writes. [PostgreSQL 18 index catalog](https://www.postgresql.org/docs/18/catalog-pg-index.html), [PostgreSQL 18 upsert contract](https://www.postgresql.org/docs/18/sql-insert.html#SQL-ON-CONFLICT)

On the installed Helsinki candidate, the asset fault and recovery assertions passed for health, Operations, Wallets and the direct stylesheet request. After permission was restored, the direct asset returned the identical bytes and immutable cache header. The missing address key and invalid concurrent unique index each produced 503 in health, Operations and wallet save. A repeat save of an existing address still succeeded with an immediate and a deferrable index side by side. With a fresh address under that same index combination, the actual save, readiness and Operations all returned 503. Restoring a compatible key returned each to 200. The isolated suite passed 75 tests in 105.042 s. The temporary services and volumes were removed.

The exact candidate passed the required Repository check with 75 Python tests, 39 Chromium checks and the isolated database restart and rollback probe. This is executor and CI evidence. Independent acceptance and protected integration remain due. [Required Repository check](https://github.com/PolySia-Systems/PolySia/actions/runs/47177538564/job/144507412863)

## Section 8 dependency

The current [hygiene ledger](project-hygiene.md) owns F05/F06. The operator status and recovery procedures are in the [operator guide](../recovery.md).
