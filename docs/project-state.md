# PolySia current state

Use the [current source baseline](technical-baseline.md) for a fresh development workspace. For an existing installation, verify its actual release and use the [matching recovery tools](recovery.md). A checkout, a successful check or a past assignment does not authorize an installation or a new mission.

## Current source and continuation

The v2.3 engineering improvement was integrated through [PR #52](https://github.com/PolySia-Systems/PolySia/pull/52) at `2eef2823bd9bf2367b3f31687e31d3459de844f1`. Its independent acceptance and [protected check](https://github.com/PolySia-Systems/PolySia/actions/runs/49026035737) cover the updated harness, runtime, recovery and deterministic product scope. [PR #53](https://github.com/PolySia-Systems/PolySia/pull/53) integrated the bounded correction rules at `e24c6f5595b82e867b0d82675c0ec7959f35a6ea`. Its [candidate check](https://github.com/PolySia-Systems/PolySia/actions/runs/49027509162) passed. The [subsequent protected check](https://github.com/PolySia-Systems/PolySia/actions/runs/49028032819) passed the Python and host checks but failed one of 89 browser cases on Back navigation from Operations. The follow-up synchronizes the affected Wallets journey with the mounted destination; verify the latest protected main [Repository check](https://github.com/PolySia-Systems/PolySia/actions/workflows/ci.yml?query=branch%3Amain) on its actual revision before treating delivery as qualified.

Use the current protected [main](https://github.com/PolySia-Systems/PolySia/tree/main), its [technical baseline](technical-baseline.md) and owning locks for the next authorized assignment. No owner installation was performed by the engineering improvement or its follow-ups. The recorded installation below remains a separate release identity; keep its matching recovery route. Actual fresh-session use of the new rules and reductions in development effort or quota consumption are not established by integration. Verify effective routing and measure comparable outcomes during the next authorized work. No new product mission or funded use is authorized.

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
