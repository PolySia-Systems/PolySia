# PolySia current state

Runbook 02 revision 1.7 closed on 10 December 2026. Work began on protected main at `25340369a983f552af707f40e4ff7b7ca327c698` from source package SHA-256 `a3e04b871c02bcd43cb6623f1ab07fd9f450344cd2639e04a65f13262bd762a2`.

## Release and installation

The first release passed independent review at `ed533c2` and was installed in Helsinki on 5 December from protected revision `1988e9c`. The 5 December post-installation census found an empty workspace. The owner subsequently restored the pre-installation snapshot and updated the server. Workspace changes between that census and the reset are outside the verified history. [Original delivery](https://github.com/PolySia-Systems/PolySia/pull/46) · [Qualification and retained evidence](acceptance.md#runbook-02-research-strategy-and-interface-qualification)

On 10 December the independent reviewer accepted the saved-run correction at `5eb6164028f1cebf5979b333f66e6e389ce81847`. Its complete source tree matches protected revision `4fbd5db8897e78ee6cbe2ce3ccdf52b5a2a815be`. [Delivery PR](https://github.com/PolySia-Systems/PolySia/pull/47) · [Required check](https://github.com/PolySia-Systems/PolySia/actions/runs/48503215820)

The owner installation runs that protected revision on the app and worker, both using image `sha256:228e563efc4b8fe96bd64f8e72f078a718b0230ccbe2c53c01af263c86ece585`. The three services passed readiness on PostgreSQL 18.7 and schema 5 in Shadow mode with Live disabled. The two root updater helpers matched the release, and the systemd path and timer were active and enabled. [Owner access and startup](../START_HERE_FA.md)

After the owner browser checks, the isolated QA services, volumes, network, temporary image tags and release staging directory were retired. A final SSH check confirmed owner readiness at `127.0.0.1:18765`, the four owner volumes and the separately managed `3x-ui` service.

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
