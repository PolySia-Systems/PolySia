# PolySia current state

For a new workspace, follow the [source baseline](technical-baseline.md). For an installation, verify its release and select [matching recovery tools](recovery.md). A checkout, passing check or past assignment grants no installation or mission authority.

## Current source and continuation

**Candidate.** [Draft PR #59](https://github.com/PolySia-Systems/PolySia/pull/59) on `codex/backend-api-foundation` records the exact source, qualification and remaining allowance. Backend and API covers the installed research flow, durable evidence, commands and complete API replacement. Pre-merge work includes observation identity, bookmark recovery, shared API definitions and documentation.

**Accepted base.** The owner accepted [Block 02](https://github.com/PolySia-Systems/PolySia/pull/58) on 14 December 2026. [Protected main](https://github.com/PolySia-Systems/PolySia/actions/runs/49181849795) `7d7d60b5189e7eb4e4993e296af7d7386c50c0c1` matches reviewed tree `f6598cf766c09f5df7390ad23f47e406c704debd`. Helsinki journey QA verified second parent `59885745ce73f1fb939b04a558b96580d4504d1c` with identical app and worker images. Preserve [research to draft](acceptance.md#research-to-draft), graphical 4.1 and [Composable UI Architecture](architecture.md#composable-ui-architecture) from Block 01 onward. Use schema automation at the data boundary and compose shared components directly.

**Dispatch.** Backend and API SHA-256 `f457ae29f09c7f7e8af95b55f4574c69a0455fb440d1371e915329373faf68d8`. Independent restore isolation and full SDK supplement SHA-256 `101018be4eb42cbcc1a53aedda299c834e1387a79b2be0ac0dc90ac0ce16f966`.

One executor, one independent final reviewer. Start 03:52 Tehran, 300 active minutes including 60 for qualification and corrections. Reassess every 30 active minutes. No reset of time or correction limits. Require protected checks, exact installation proof on fresh isolated nontrading QA with deterministic fixtures and independent acceptance before owner decision. Rebuild disposable state. No merge, rollout, updater installation, private access, funding or Block 03.

**Earlier checks.** `2eef2823bd9bf2367b3f31687e31d3459de844f1` has scoped independent acceptance and [CI evidence](https://github.com/PolySia-Systems/PolySia/actions/runs/49026035737) for harness, runtime, recovery and deterministic checks. `e24c6f5595b82e867b0d82675c0ec7959f35a6ea` integrated bounded corrections.

## Foundation v2.5 release

The last verified Helsinki owner installation used `c3a8376020a8601250fadfd25d77c3490ae90e31` and app/worker image `sha256:1b48c3e2ac6ca08fc5b08b538de4f37d36bb4d0a7f650784e86d54fa62ca6434`. [Protected integration, staged update and service receipts](acceptance.md#integrated-foundation-checkpoint) on 12 December 2026 showed Shadow ready on schema 5 with Live disabled. Fresh PR #59 workspaces use schema 6.

Follow [Connect and verify](../README.md#connect-and-verify) to check the running revision and readiness. From the authorized installation directory with its actual Compose project and port, run `python3 tools/ops.py status --json`. Compare both service revisions and image IDs with the protected release receipt.

```sh
for service in app shadow-worker
do
  docker compose exec -T "$service" cat /app/polysia/release.txt
  docker inspect --format '{{.Image}}' "$(docker compose ps -q "$service")"
done
```

For interrupted updates or host loss follow [recovery](recovery.md).

[Supported behavior](acceptance.md#requirement-map) · [API and runtime](architecture.md) · [Operating limits](acceptance.md#core-decisions-and-operating-limits)

## Runbook 02 installation history

The 5 December Runbook 02 installation census found an empty workspace. The owner later restored the pre-installation snapshot. Changes between the census and reset remain outside the verified workspace history. The 10 December correction at `4fbd5db8897e78ee6cbe2ce3ccdf52b5a2a815be` preceded the recorded Foundation update.

## Open gates

| Gate | Owner and trigger |
| --- | --- |
| Graphical qualification | Qualify each successor against interaction and quality requirements in an authorized assignment with independent review and required owner approval. |
| Human usability | Installation, recovery and research task comprehension remain unobserved by representative users. Record actual human outcomes separately from agent and browser checks. |
| Natural activity and coverage | A separately assigned bounded public observation can verify a natural eligible entry and exit, longer cadence and an attributable provider correction. Twelve sampled independent Shadow polls observed no eligible entry. Use the [controlled workload evidence](acceptance.md#integrated-foundation-checkpoint) only within its tested envelope. |
| Historical estimates | Public samples lacked causal price, depth and follower receipts for historical fill claims. [Coverage limits](api/selection-review.md#historical-feasibility-and-natural-forward) |
| Private account and funded gate | Provider support, relevant qualification and explicit authority for the intended wallet and limits are due before private or funded execution. [Account authority](architecture.md#public-wallets-and-account-authority) |

Further account integration and funded execution work requires a separate owner assignment and the applicable authority and qualification gates.
