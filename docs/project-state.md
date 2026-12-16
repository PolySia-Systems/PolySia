# PolySia current state

For a new workspace, follow the [source baseline](technical-baseline.md). For an installation, verify its release and select [matching recovery tools](recovery.md). A checkout, passing check or past assignment grants no installation or mission authority.

## Current source and continuation

**16 December 2026 · Block 05A only.** The owner accepted integrated 04 for nontrading engineering entry only. Physical device and private route, unaided human use, visual approval and Helsinki monitoring remain open. No pass or broader exception. [#61](https://github.com/PolySia-Systems/PolySia/pull/61) 2db060f and 6f7929b share tree ac02555. [#62](https://github.com/PolySia-Systems/PolySia/pull/62) f0d0f7c and protected main 41fb61208c270c417492c85ed448f5a0913f1b38 share tree 0a0ff9f6e2fbd605ed59c80242a334c23727210b. [Push CI passed](https://github.com/PolySia-Systems/PolySia/actions/runs/49767739948). Helsinki was reset. Verified operator access, Docker socket, Compose, host Python, no PolySia project, volumes or listeners on 18885–6. Unrelated services remain in place. No current owner installation.

**Assignment.** One local writer on `codex/account-reads` and fresh mandatory reviews only, GPT-6.3 Astra xhigh. Start 13:47:47 Tehran. 240 cumulative active minutes including reviews, last 55 reserved. Credits unknown. Public reads, synthetic recovery and fresh isolated Shadow QA only. No private access, signing, protected credentials, financial effects, production, integration or 05B. [Acceptance](acceptance.md#account-reads) tracks the due work. [Draft #63](https://github.com/PolySia-Systems/PolySia/pull/63) records the current candidate, CI and Helsinki identities. At 15:57 Tehran charge approximately 133 active minutes including earlier reviews and the interrupted review. About 107 remain including the reserve. The owner requires the final Wallets presentation and identity checks. Reuse unchanged admission and recovery evidence from ee5e5a7. Wallets owns the selection and disclosure, the shared header owns spacing and Operations owns diagnostic detail. Keep financial facts, public watching, permissions and worker limits at their current owners. Verify the revised installed journey, keyboard, layout and identity loss in the existing browser suite. Final CI and independent acceptance apply to the frozen revision. The draft holds final identities, verdict and remaining allowance. No protected update across schema revisions.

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
