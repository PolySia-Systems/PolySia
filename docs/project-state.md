# PolySia current state

For a new workspace, follow the [source baseline](technical-baseline.md). For an installation, verify its release and select [matching recovery tools](recovery.md). A checkout, passing check or past assignment grants no installation or mission authority.

## Current source and continuation

**16 December 2026 · Block 05B only.** [Account reads #63](https://github.com/PolySia-Systems/PolySia/pull/63) accepted for nontrading engineering. Head 354fcfea70f876e6102009ce562c88492b1ae894 and protected main 6e5dd578da11488054db00688750c7c61a278d19 share tree 343f1d02cad86f4110ac68196b2a335e1b6cd57f. [Post-merge CI](https://github.com/PolySia-Systems/PolySia/actions/runs/49801492777) passed. Helsinki retains that head on app and worker, image sha256:cfd4acb7ba26095b043a4347e5a6542398d2066575c83f9b93042197eb07981d, ready on schema 8 with Live disabled. Preserve it. The installed updater requires identical deployment and storage definitions, including strategy_policy.py. Use a fresh isolated QA project.

**Assignment.** One local writer on `codex/strategy-execution` from that main, GPT-6.3 Astra xhigh with fresh mandatory reviewers only. Start 16:42 Tehran, 480 cumulative active minutes including reviews, last 105 reserved, credits unknown. Development schema, public reads, isolated nontrading QA, sanitized draft and CI only. No private access, signing, funding, production, integration or Block 06. M3 and M4 require separate authority. [Acceptance](acceptance.md#strategy-and-execution) owns due checks. [Draft #64](https://github.com/PolySia-Systems/PolySia/pull/64). At 18:35 Tehran ~120 active minutes including 7 independent, ~360 left including 105 reserved. Local schema 11. Installed four-mode Replay proof on 4938bdf, separate isolated activity and recovery on development overlays. Isolated c940039 with UI cases updated at 3c6101e. No external authority.

**Current continuation** · After 78f99c5 including fd70124. Owner verdict CHANGES REQUIRED. Resumed 20:36 Tehran after interruption at 18:44, ~134 active minutes including 7 independent, ~346 remaining including 105 reserved. Both first-view sizing layouts passed. Installed competing edit on verified revision 1 retained each exact review through replacement and removal with one save. Operations → Independent reproduced two visible headings, the requested one at y=1191. Next prove one adaptive shell, comparison → Builder → exact return at both widths. Check the CI Independent fixture after earlier writes. Then B05.4 generated directory and control checks, fencing, supervision, protective exits and reconciliation with all five counterexamples. Keep timeout, clipped recovery, a source 33 ms ahead and reader isolation evidence. First-view coverage starts before scrolling. No real account or financial authority.

## Foundation v2.5 release

Before the reset the Helsinki owner installation used `c3a8376020a8601250fadfd25d77c3490ae90e31` and app/worker image `sha256:1b48c3e2ac6ca08fc5b08b538de4f37d36bb4d0a7f650784e86d54fa62ca6434`. [Protected integration, staged update and service receipts](acceptance.md#integrated-foundation-checkpoint) on 12 December 2026 showed Shadow ready on schema 5 with Live disabled.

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

Actual consent and funded execution require separate authority and qualification.
