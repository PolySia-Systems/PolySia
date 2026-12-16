# PolySia current state

For a new workspace, follow the [source baseline](technical-baseline.md). For an installation, verify its release and select [matching recovery tools](recovery.md). A checkout, passing check or past assignment grants no installation or mission authority.

## Current source and continuation

**Integrated Block 03.** [PR 60](https://github.com/PolySia-Systems/PolySia/pull/60) records the accepted head b73f2b26e62b124922b8015b5ec4beff34c94baf, independent verdict and isolated installation. Protected main 62b1402362351151d89a34223de4e7816c7fedad has the same tree 5097c555e8faee6fa33a594683466a12b7ad6e6f. [Repository check](https://github.com/PolySia-Systems/PolySia/actions/runs/49715340617) passed. Helsinki QA on 18881 was healthy with its worker stopped. This is separate from the owner installation.

**16 December 2026 assignment.** Started 09:39:57 Tehran. 330 active minutes including reviews, 75 reserved. Credits unknown. Single direct writer and fresh mandatory reviewers on GPT-6.3 Astra xhigh. Prepare two drafts against main. First qualify 03A on `codex/upgrade-shadow`. Branch `codex/product-qualification` only at a clean locally qualified parent. Final 04 acceptance requires separate parent acceptance, integration and protected verification. No merge, production changes, private access, signing, funding, paid services or Block 05. Only fresh isolated Shadow QA and synthetic recovery fixtures.

**Checkpoint at 10:24.** Charge 61 active minutes including 16 reserved against completed reviews. 269 remain including the 75-minute qualification reserve. No change to authority. Keep the existing Linux runtime, matching and reporting owners. The reviewed visual direction is unchanged. Keyboard handling moved to the Base UI confirmation behavior after two return-focus corrections. Short-screen visibility is a separate alert layout issue. Local regression now covers both focused actions. Require independent confirmation on the installed candidate, including the first-view findings. Preserve matching evidence and avoid further work on the displaced approach.

**Due checks.** 03A.1 covers Linux locks, monitoring images, adapter, public SDK, partial purchase, sale, replay and restart. Preserve server policy, storage, typed identities, independent posting and UTC checks. 03A.2–3 cover creation, monitoring, partial results and shared controls throughout the product. Require an early independent wide and phone assessment before propagation, architecture rejection fixtures, installed readback, CI, independent and owner verdicts. 04 covers alternate consumer removal, cold continuation, host independence and a larger operator-only archive through held recovery. Physical device, private route and unaided human results need owner participation. See [acceptance](acceptance.md#upgrade-and-qualification).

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
