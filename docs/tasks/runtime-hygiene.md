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
| F18, F19 · Installed tooling and configuration | `0519d61` recorded the hashes and observed scope of the existing Addy, UI/UX Pro Max and Impeccable packages. The laptop instruction hashes matched all four recorded entries. Git ignored local `.env` files and the secrets directory. The tracked historical environment sample and third-party notices remain available. The project configuration retained the protected Sol routing from #36 after rebase. [Capability lock](../capabilities.lock.json) |

## Rebased execution and evidence retention

Git range-diff identified all five implementation patches as equivalent after rebasing. The shared Shadow test module retained both the installed-provenance case and the #35 coverage assertions. Helsinki ran the Git archive of `f3e71520b9f1fb45c3c7c4259c00718fe954823d`. Its status identified that exact revision in Shadow mode on schema 1 with live execution disabled. The workflow's discovery step passed 71 tests without skips, including the added #35 coverage case. The same nine HTTP observations matched `d1b42e7`. This was executor qualification. The draft's required CI and a fresh independent practical review gate integration.

The Helsinki qualification host retains the private source archives, shell scripts and raw receipts under these operator paths. Reproduction requires equivalent disposable Compose projects and free loopback ports.

| Directory under the operator home | Primary raw evidence |
| --- | --- |
| `polysia-qa-hygiene-baseline-58e9bff` | `baseline.sh`, `history.py`, `old-receipts.json` |
| `polysia-qa-hygiene-candidate-6f43565` | `candidate.sh`, `qualification.log`, `old-receipts-after.json` |
| `polysia-qa-hygiene-ci-f634650` | `qualify.sh`, `discovery-pass.log`, `discovery-negative.log` |
| `polysia-qa-hygiene-api-d1b42e7` | `qualify.sh`, `routes.py`, `before.json`, `after.json`, `discovery-pass.log` |
| `polysia-qa-hygiene-rebase-f3e7152` | `qualify.sh`, `status.json`, `routes.json`, `discovery-pass.log`, `discovery-unreadable.log`, `discovery-empty.log`, `cleanup.log` |

The isolated `polysia-hygiene-base` and `polysia-hygiene-run` Compose projects used loopback ports 18842 and 18843. Cleanup removed the projects' synthetic containers, volumes, networks and local image tags and checked for closed listeners. Raw inputs and results were retained in operator-only directories.

## Section 8 dependency

F05 and F06 remain open in the Section 8 project hygiene work. `foundation_probes` still supports the operator transaction and restart check and forms part of the backup format. The restore guard recognizes archives predating watched wallets or joint replays. Resolve that compatibility in the owning schema migration. Restore a representative historical backup into a disposable nontrading namespace, compare retained records and receipts, and exercise post-upgrade writes and another backup/restore. Retire a probe or reader only after its replacement and archive recovery have been verified. See the [backup/restore contract](../recovery.md) and the [schema guard](../../polysia/backup_contract.py).
