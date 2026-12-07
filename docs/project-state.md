# PolySia current state

Runbook 02 revision 1.7 was accepted on 5 December 2026. Development began on protected main at `25340369a983f552af707f40e4ff7b7ca327c698`. The source package SHA-256 was `a3e04b871c02bcd43cb6623f1ab07fd9f450344cd2639e04a65f13262bd762a2`.

## Release and installation

| Stage | Verified identity and outcome |
| --- | --- |
| Independent acceptance | The reviewer accepted `ed533c29a51d7c4cf96de66ad4d62eea12900b76`. Inspection covered recovery, finance, private diagnostics, mobile readability and the research-to-draft-to-run journey. [Acceptance](acceptance.md#runbook-02-research-strategy-and-interface-qualification) |
| Protected integration | `1988e9ce47d514271d1456760e9bf3aa1827f841` has the same tree as the accepted candidate. Required CI passed before and after the merge. [Delivery PR](https://github.com/PolySia-Systems/PolySia/pull/46) · [Protected-merge check](https://github.com/PolySia-Systems/PolySia/actions/runs/47521472752) |
| Isolated qualification | The merged release ran in Helsinki with PostgreSQL 18.7 and schema 5. All 13 research fixture and installed UTC-report browser checks passed on its image. |
| 5 December installation | On 5 December at 12:54 UTC the app and worker in `polysia-dev` were verified on image `sha256:69b7c3e39ae4c9c022ca768cd614de1325a02fc9baa6d2364215a1eb5f30b8c1`. The locked cutover replaced the audited empty database inside the existing cluster. The protected tunnel endpoint serves schema 5 in Shadow with Live disabled. Saved, Operations and Shadow runs rendered read-only at 390 px in Light and 1440 px in Dark, without page errors or horizontal overflow. Both root helper files matched the release, the updater path and timer were active, and SSH and the separate `3x-ui` service were available. |

On 7 December the designated host had restarted. The PolySia installation, Docker images and volumes were absent. The accessible system disk showed no PolySia database or backup. The 5 December cutover census confirmed an empty workspace at that time. Any subsequent workspace changes are unknown. Only the owner can identify any separately held archive or provider snapshot from that interval. If one is identified, restore it in a separate nontrading namespace with its matching trusted release and reconcile it against the owner’s records. [Recovery](recovery.md)

## Supported journeys and ownership

- Discovery provides Predictions, Combos and Perps standings with scoped public evidence, search and compatible comparisons. A Predictions selection can carry an exact budget, entry allowance and exit rule through a saved draft to Shadow. The Saved workspace links retained budget decisions and draft revisions to their UTC reports. [Source coverage and recovery](api/selection-review.md)
- Discovery, Saved, Strategy Builder, Operations, Wallets, independent Shadow, shared Forward and shared Replay use the bundled workspace. The next interface assignment can extend the [design system](design/identity.md), [API and implementation owners](architecture.md) and [fixture and Fast Refresh workflow](../POLYSIA_EXECUTION_SETUP.md#edit-and-test-the-workspace).
- Strategy and execution work uses the canonical strategy, reservation, submission and journal owners. Keep simulated outcomes, observed affordability and official leader performance distinct. An unidentified or incomplete execution remains unavailable. [Financial boundaries](architecture.md#shadow-execution-and-reporting)
- The owner retains the nine previously verified preparation evidence files. Runbook 02 evidence is held separately in `PolySia-review-evidence`. [Verification and measured limits](acceptance.md)

## Open gates

| Gate | Owner and trigger |
| --- | --- |
| Human usability | Owner feedback from using the installed research workflow. The independent agent and browser observations are recorded separately. |
| Natural activity and coverage | A separately assigned bounded public observation can verify a natural eligible entry and exit, longer cadence and an attributable provider correction. Twelve sampled Forward polls observed no eligible entry. In the contention test the first cold poll took 15.212 seconds against a ten-second target. |
| Historical estimates | Public samples lacked the causal price, depth and follower receipts necessary to establish historical fills. Recorded Replay and prospective Shadow are available. |
| Private account and funded gate | Provider support, relevant qualification and explicit authority for the intended wallet and limits are due before private or funded execution. |

Runbooks 03 and 04 require a new owner assignment. [Access and startup](../START_HERE_FA.md) · [Independent recovery](recovery.md)
