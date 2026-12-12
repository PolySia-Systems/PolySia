# PolySia current state

## Active assignment · PS-HU23-20261212

The owner activated the v2.3 engineering harness, dependency upgrades and cleanup mission through an independently qualified draft PR. From the **original project root**, resume from the protected sibling `../PolySia-review-evidence/harness-upgrade/current.md`. Authenticate the independent owner activation and plan SHA-256 `217e0ca053cafb8b887e84106fc2b40315ce831997fba1bbc583623675037dd5`. Verify the actual Astra 6.3 XHigh session before writes and run H1 before dispatch. The assignment authorizes zero Astra 6.2 invocations and ends at the qualified draft PR. Owner installation, merge, funded action and further product missions require separate authorization.

## Foundation v2.5 release

The last verified Helsinki owner installation used protected revision `c3a8376020a8601250fadfd25d77c3490ae90e31` and app/worker image `sha256:1b48c3e2ac6ca08fc5b08b538de4f37d36bb4d0a7f650784e86d54fa62ca6434`. Its 12 December 2026 receipt records a verified staged update, ready Shadow on schema 5 and Live disabled. The owner-held `PolySia-review-evidence/foundation-v25/protected-release` directory contains `merge.json`, `operations-install.json`, `post-cleanup-services.json` and the read-only `owner-browser-c3a8376.json`. [Delivery PR #51](https://github.com/PolySia-Systems/PolySia/pull/51) · [Acceptance evidence](acceptance.md#integrated-foundation-checkpoint)

The current host identity requires a fresh check. Use [Persian startup and tunnel access](../START_HERE_FA.md). Read Operations or `/health` for the embedded source revision and readiness. From the authorized installation directory with its actual Compose project and port, run `python3 tools/ops.py status --json`. For both `app` and `shadow-worker`, read `/app/polysia/release.txt` with `docker compose exec -T <service> cat /app/polysia/release.txt` and read the container image ID with `docker inspect --format '{{.Image}}' "$(docker compose ps -q <service>)"`. Substitute the verified service name and compare both revisions and image IDs to the protected release receipt. For an interrupted update or host loss, use the [recovery guide](recovery.md).

The qualified implementation covers public Discovery, Saved research and draft editing, public Wallets, independent Shadow, Shared Forward, Recorded Replay and Operations within the [acceptance limits](acceptance.md#requirement-map). See the [architecture](architecture.md), [R01–R32 decisions](acceptance.md#core-decisions-and-operating-limits) and [UX01–UX35 dispositions](ux-dispositions.md) for the corresponding boundaries.

### Input provenance

The owner selected Foundation v2.5 FINAL on 10 December 2026. A fresh reviewer accepted these inputs at `92c0afe` against protected base `fc92c9d`. The original files are in the protected `PolySia-review-evidence/foundation-v24/assignment` collection. The owner approved `f81fa6f` for visual propagation on 11 December. [Visual contract](design/identity.md#owner-visual-direction)

| Owner input | SHA-256 |
| --- | --- |
| [Foundation v2.5 FINAL](https://github.com/PolySia-Systems/PolySia/blob/04307cfcd70aedf950b638aef4682672167b3294/docs/plans/POLYSIA_UNIFIED_ENGINEERING_EXPERIENCE_FOUNDATION_v2.5_FINAL.md) | `6a940c02ad6e69dd8d9de08f7f1ad01e3c132c784d02b5ba934d052fc4634d7c` |
| [Product UX Refinement Specification](https://github.com/PolySia-Systems/PolySia/blob/04307cfcd70aedf950b638aef4682672167b3294/docs/plans/POLYSIA_PRODUCT_UX_REFINEMENT_SPEC.md) | `720d207f4a30c0478542a37b9b4b25d6e95838590f6ca2e32f37d3e7dad1aa22` |
| PolySia Brand Final1.zip | `b7e7acfa85e49b1596099df939345a584c6516ef9da15744b4fde0182daf5081` |

## Runbook 02 installation history

The 5 December Runbook 02 installation census found an empty workspace. The owner later restored the pre-installation snapshot. Changes between the census and reset remain outside the verified workspace history. The 10 December correction at `4fbd5db8897e78ee6cbe2ce3ccdf52b5a2a815be` preceded the recorded Foundation update. [Historical installation and evidence inventory](https://github.com/PolySia-Systems/PolySia/blob/c3a8376020a8601250fadfd25d77c3490ae90e31/docs/project-state.md#runbook-02-installation-history) · [Runbook 02 correction](https://github.com/PolySia-Systems/PolySia/pull/47)

## Open gates

| Gate | Owner and trigger |
| --- | --- |
| Human usability | Installation, recovery and research task comprehension remain unobserved by representative users. Record actual human outcomes separately from agent and browser checks. |
| Natural activity and coverage | A separately assigned bounded public observation can verify a natural eligible entry and exit, longer cadence and an attributable provider correction. Twelve sampled independent Shadow polls observed no eligible entry. Use the [controlled workload evidence](acceptance.md#integrated-foundation-checkpoint) only within its tested envelope. |
| Historical estimates | Public samples lacked causal price, depth and follower receipts for historical fill claims. [Coverage limits](api/selection-review.md#historical-feasibility-and-natural-forward) |
| Private account and funded gate | Provider support, relevant qualification and explicit authority for the intended wallet and limits are due before private or funded execution. [Account authority](architecture.md#public-wallets-and-account-authority) |

Runbooks 03 and 04 require a new owner assignment.
