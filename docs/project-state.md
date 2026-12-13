# PolySia current state

Use the [current source baseline](technical-baseline.md) for a fresh development workspace. For an existing installation, verify its actual release and use the [matching recovery tools](recovery.md). A checkout, a successful check or a past assignment does not authorize an installation or a new mission.

## Current source and continuation

The [Composable UI Architecture](architecture.md#composable-ui-architecture) baseline applies from Block 01 through subsequent graphical assignments. The owner added this requirement during Block 01. Use the existing schema automation at the data boundary and compose rendered surfaces directly from shared components.

Block 01 is the active graphical assignment on `codex/graphical-foundation`, based on `d0520c63b67c739f9dcbbb75b7ee97238a36404e` (tree `0e2e02c7b377463c51741afd6cc70a4dcce3c54d`). The 13 December 2026 grant covers a single executor, the retained Discovery slice, approved web artwork, isolated nontrading QA and a draft PR. The owner approved preset `b7BFbMxKy` as a starting point. The [acceptance map](acceptance.md#discovery-foundation) is the graphical checkpoint under Q01/A10. See [preview](../README.md#preview-discovery), [architecture](architecture.md#discovery-delivery) and [interaction requirements](product-interaction-requirements.md). The PR records the exact head, tree, checks and target receipts separately from the installed release below.

The initial 90-minute checkpoint ended at [4fbafa0](https://github.com/PolySia-Systems/PolySia/commit/4fbafa0cee0020ecad3e7bd533c3b6fb74089dab). Its [required check](https://github.com/PolySia-Systems/PolySia/actions/runs/49155781963) passed, including 20 browser cases and recovery. The owner reported visual approval of that preview and requested a bounded correction and a user-path walkthrough. Oxlint now rejects conditional hooks, missing dependencies and browser history outside platform navigation, including qualified access. Back and Forward close transient panels through traversal events. Independent review of `3db1003` required corrections to wallet identity during refresh, doubled text and initial appearance. [PR 57](https://github.com/PolySia-Systems/PolySia/pull/57) records the current candidate, verification and independent decision. No protected merge, owner install or Runbook 03 action. Block 02 requires a separate assignment after acceptance.

Protected revision `2eef2823bd9bf2367b3f31687e31d3459de844f1` has scoped independent acceptance and recorded CI run `49026035737` for the harness, runtime, recovery and deterministic checks. Revision `e24c6f5595b82e867b0d82675c0ec7959f35a6ea` integrated the bounded correction rules. The recorded installation below has a separate release identity and matching recovery path.

## Foundation v2.5 release

The last verified Helsinki owner installation used protected revision `c3a8376020a8601250fadfd25d77c3490ae90e31` and app/worker image `sha256:1b48c3e2ac6ca08fc5b08b538de4f37d36bb4d0a7f650784e86d54fa62ca6434`. Its 12 December 2026 receipt records a verified staged update, ready Shadow on schema 5 and Live disabled. The recorded evidence includes protected integration, installation and service identity receipts. [Acceptance evidence](acceptance.md#integrated-foundation-checkpoint)

The current host identity requires a fresh check. Use [Persian startup and tunnel access](../START_HERE_FA.md). Read `/health` for the embedded source revision and readiness. From the authorized installation directory with its actual Compose project and port, run `python3 tools/ops.py status --json`. For both `app` and `shadow-worker`, read `/app/polysia/release.txt` with `docker compose exec -T <service> cat /app/polysia/release.txt` and read the container image ID with `docker inspect --format '{{.Image}}' "$(docker compose ps -q <service>)"`. Substitute the verified service name and compare both revisions and image IDs to the protected release receipt. For an interrupted update or host loss, use the [recovery guide](recovery.md).

For supported behavior and limits, see the [acceptance map](acceptance.md#requirement-map), the [API and runtime architecture](architecture.md) and the [operating decisions](acceptance.md#core-decisions-and-operating-limits).

## Runbook 02 installation history

The 5 December Runbook 02 installation census found an empty workspace. The owner later restored the pre-installation snapshot. Changes between the census and reset remain outside the verified workspace history. The 10 December correction at `4fbd5db8897e78ee6cbe2ce3ccdf52b5a2a815be` preceded the recorded Foundation update.

## Open gates

| Gate | Owner and trigger |
| --- | --- |
| Graphical qualification | Qualify the successor against the interaction and quality requirements in an authorized design assignment, with independent review and required owner approval. |
| Human usability | Installation, recovery and research task comprehension remain unobserved by representative users. Record actual human outcomes separately from agent and browser checks. |
| Natural activity and coverage | A separately assigned bounded public observation can verify a natural eligible entry and exit, longer cadence and an attributable provider correction. Twelve sampled independent Shadow polls observed no eligible entry. Use the [controlled workload evidence](acceptance.md#integrated-foundation-checkpoint) only within its tested envelope. |
| Historical estimates | Public samples lacked causal price, depth and follower receipts for historical fill claims. [Coverage limits](api/selection-review.md#historical-feasibility-and-natural-forward) |
| Private account and funded gate | Provider support, relevant qualification and explicit authority for the intended wallet and limits are due before private or funded execution. [Account authority](architecture.md#public-wallets-and-account-authority) |

Further account integration and funded execution work requires a separate owner assignment and the applicable authority and qualification gates.
