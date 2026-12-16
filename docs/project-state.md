# PolySia current state

For a new workspace, follow the [source baseline](technical-baseline.md). For an installation, verify its release and select [matching recovery tools](recovery.md). A checkout, passing check or past assignment grants no installation or mission authority.

## Current source and continuation

**Integrated Block 03.** [PR 60](https://github.com/PolySia-Systems/PolySia/pull/60) records the accepted head b73f2b26e62b124922b8015b5ec4beff34c94baf, independent verdict and isolated installation. Protected main 62b1402362351151d89a34223de4e7816c7fedad has the same tree 5097c555e8faee6fa33a594683466a12b7ad6e6f. [Repository check](https://github.com/PolySia-Systems/PolySia/actions/runs/49715340617) passed. Helsinki QA on 18881 was healthy with its worker stopped. This is separate from the owner installation.

**16 December 2026 assignment.** Started 09:39:57 Tehran. 330 active minutes including reviews, 75 reserved. Credits unknown. Single direct writer and fresh mandatory reviewers on GPT-6.3 Astra xhigh. Prepare two drafts against main. First qualify 03A on `codex/upgrade-shadow`. Branch `codex/product-qualification` only at a clean locally qualified parent. Final 04 acceptance requires separate parent acceptance, integration and protected verification. No merge, production changes, private access, signing, funding, paid services or Block 05. Only fresh isolated Shadow QA and synthetic recovery fixtures.

**Checkpoint at 11:06 Tehran.** 154 active minutes charged including 67 allocated for review, 176 remain including 75 reserved. [Draft #61](https://github.com/PolySia-Systems/PolySia/pull/61) first local freeze 22dfa36ca57ccb5c685af217c4a3696719568d3a, tree 4f3238025b1aa12645ed6a1c64d4f38cf72079b0. The independent archive work began on fe5633c after local qualification. The child fast-forwarded once to bbc3a3b1f537ba28e58b1d85014f103c4812af9b (tree 4e46111d1b4f99178cc62b4d8bc8a9c0fadbb090) after the [period correction](acceptance.md#upgrade-and-qualification) and the typed regression test. Local installed app and worker matched 2433cebf27aeea609e0a4d204990962c5d2ef06b4105442d3673be34ceae8af8, schema 7, Shadow with Live disabled. [Parent CI](https://github.com/PolySia-Systems/PolySia/actions/runs/49745002983) and independent acceptance pending. Two early focus-return attempts were superseded by shared focus management. The bulk history probe exceeded the database statement deadline in one large insert. Batches of 25 passed without increasing any timeout.

**04 scope.** Test an independent layout in the isolated frontend harness using the same data clients and shared controls, with a matching saved receipt and no activation. Prove a cold handoff and independent operator route. Only the archive producer and maintenance tools may select channel capacity. Preserve the web contract, schema, updater checks and snapshot interlocks. Require a larger synthetic operator export and held restores with unchanged financial history, stale command refusal and explicit recovery. No phone or authorized device-local route available here. Keep human decisions open.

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
