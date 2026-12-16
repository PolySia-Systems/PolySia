# PolySia current state

For a new workspace, follow the [source baseline](technical-baseline.md). For an installation, verify its release and select [matching recovery tools](recovery.md). A checkout, passing check or past assignment grants no installation or mission authority.

## Current source and continuation

**Integrated Block 03.** [PR 60](https://github.com/PolySia-Systems/PolySia/pull/60) records the accepted head b73f2b26e62b124922b8015b5ec4beff34c94baf, independent verdict and isolated installation. Protected main 62b1402362351151d89a34223de4e7816c7fedad has the same tree 5097c555e8faee6fa33a594683466a12b7ad6e6f. [Repository check](https://github.com/PolySia-Systems/PolySia/actions/runs/49715340617) passed. Helsinki QA on 18881 was healthy with its worker stopped. This is separate from the owner installation.

**Joint assignment, 16 December 2026.** The owner authorized drafts against main, isolated nontrading QA, compatible upgrades on Python 3.14 and recovery on synthetic data only. No merge, production rollout, private account access, signing, funding, paid services or Block 05. One writer and required fresh reviewers on GPT-6.3 Astra xhigh. At 12:03 Tehran, 222 of 330 active minutes charged since 09:39:57 including 78 for reviewers, 108 remain including 75 reserved. Credits unknown. Do not treat the balance as a new grant.

**Source.** [03A #61](https://github.com/PolySia-Systems/PolySia/pull/61) on `codex/upgrade-shadow` first froze at 22dfa36ca57ccb5c685af217c4a3696719568d3a, tree 4f3238025b1aa12645ed6a1c64d4f38cf72079b0. [04 #62](https://github.com/PolySia-Systems/PolySia/pull/62) on `codex/product-qualification` started at fe5633c. The updated parent is 2db060f8677a53b761cedcc5babb8acf6917cc84, tree ac025559b333f83bf66372988735b263dedd69ac. The child combines it with the operator work in cf8b983 and the substitution in cd096a5 through ece89c2. The independent handoff passed at a7da92a. 04.2 route evidence is in 2d65a06 and 04.3 Builder recovery in 45531c6. Read the draft heads and [qualification evidence](acceptance.md#upgrade-and-qualification) before acting. Verify eligibility against the actual commit and tree.

**Isolated Helsinki fixtures.** On `polysia-03a-qa-d1a05b4` (18895), both service revisions were d1a05b405427f47e4390457699e3b231bec52bdd, image sha256:010bc093891fe879ab9a5628ab5e846fc5140a0206ee7a2f100af512049f44a8. Schema 7, PostgreSQL 19.0, Python 3.14.11, rc11, SDK 0.24.0, Shadow and Live off. Worker stopped before seeding. Subsequent parent changes affect tests only. Separate recovery source `polysia-recovery-qa-cf8b983532d5` (18897) at cf8b983532d5375fb5bba6db222fb70cafba7b80, image sha256:801b890994c46957bcf1b0286b8c199e6336b7fcbed4b86586d734dcf89e455a, both writers stopped. No trusted deployment or protected account isolation follows from sharing a host.

**Failures and next action.** Two local focus attempts gave way to shared focus management. Two alias probes led to checking role declarations. The period review is closed. Later CI exposed an invented credit in the refresh fixture, then two different touch targets during portal movement. The tests now witness each accepted report and the actual touch point. Independent 03A technical review accepted the parent and [parent CI](https://github.com/PolySia-Systems/PolySia/actions/runs/49750856492) passed. Match the latest combined check and reviewer verdict to the child head. On Helsinki, cold start missed its deadline, normal start recovered. One large insert exceeded the SQL bound, batches of 25 passed. The full seed and combined historical comparison exceeded the automated host deadline. Separate CLI recovery, readback and history checks passed. Do not reseed or start writers on the recovery fixtures. An inconsistent workspace read also left the prior Builder confirmation available. The fresh-opening route and both reused revisions passed. See the draft for final installation and allowance.

**Open gates.** Reconcile the current reviews and checks in both drafts. For the participant visit, verify a permitted private phone route and exact installation first. Open Breakwater in Forward & Replay (account ending c50003), explain the result and permissions unaided. Use only a separate synthetic inactive draft for the last-field validation, interrupted save and second-device readback. Record the device, browser, effects and owner visual verdict. No physical phone or approved phone route available to the implementer. Only after separate authorization and integration of 03A, verify protected main, compare 04 alone, update the child if necessary and recheck affected gates and independent acceptance before a separate decision on 04.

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
