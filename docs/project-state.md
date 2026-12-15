# PolySia current state

For a new workspace, follow the [source baseline](technical-baseline.md). For an installation, verify its release and select [matching recovery tools](recovery.md). A checkout, passing check or past assignment grants no installation or mission authority.

## Current source and continuation

**Block 03 only.** Owner assignment of 15 December 2026 on `codex/block-03-public-simulations`. [PR #59](https://github.com/PolySia-Systems/PolySia/pull/59) merged as `4132d79d920d0a61f2298627d614756d54543273`, tree `49938a399dfb360ef40f65cc5b67bcdad39175d0`. Protected [Repository check](https://github.com/PolySia-Systems/PolySia/actions/runs/49299416005) succeeded. Installation is separate.

**Checkpoint.** Start 23:31:40 Tehran, 15 December. 77 active minutes including 7 first-view review and 3 concurrent decision review minutes, 223 left with 60 reserved, 67 wall minutes at 00:38 Tehran on 16 December. Credits unknown. At 30 minutes the existing control stamp resolved the lifetime failure in the joint exercise. At 60, keep the same transactional owners. Reuse shared account and journal IDs. A dedicated PostgreSQL exercise showed overwritten draft evidence cannot survive browser loss at schema 6. Fresh reviewer accepted the narrow save-receipt decision on c3d1423 after independently reproducing the lost distinction. Implement only a logical transition reference, terms digest, draft ID, version and recorded time at the draft transaction owner with matching canonical schema and recovery checks. Next reassessment at 90 active minutes, each group of three commits, a material retry or a session return. One direct writer and fresh required reviewers only, GPT-6.3 Astra xhigh confirmed for the session and reviewer role. Writer acknowledges the [interaction contract](product-interaction-requirements.md#visual-language) and [due evidence](acceptance.md#block-03). First reviewer acknowledged scope. No merge, owner install, privileged update, private or funded actions or next block.

**Current task B03.1.** Explain inactivity from a saved strategy, return to its unfinished edit, recover an interrupted Shadow activation. Builder owns edits and grouped links, Independent owns simulation evidence and recovery, application owns navigation between public entries. Use shared financial display, platform query and generated transport. Python binds authoritative terms to reviewed actions under transaction locks. Preserve policy, engine, admission, recovery fences and unrelated work. Verify direct stale requests, one effect and exact readback on new and already supervised revisions. Show desktop and phone before propagation. Owner approved the first desktop and phone direction on 15 December. No representative newcomer available per owner. Human comprehension pending. Physical phone and private route unknown.

**Environment.** Strict SSH verification confirmed the assigned Helsinki host, operator and Docker access, Linux x86_64, Python 3.14.4, Engine 29.10.2 and Compose 5.8.1. Two earlier QA projects active with separate database and socket volumes. Preserve them and use a fresh isolated project for qualification. No current owner installation confirmed. Laptop base image `e13616c4d1e3` on PostgreSQL 19 schema 6, Shadow only. [Draft PR #60](https://github.com/PolySia-Systems/PolySia/pull/60) first slice `f62cb4d5890ec639584d281894ec74f0faca6978` installed on separate QA. Both images `0395c374ad36`, index SHA-256 `787cd147e697f386412216bdbb0b7206d7e7d7dd95afbd7dfe192db41d7df152`, schema 6, Live false. Worker stopped after verification for deterministic exercises. [Second candidate](https://github.com/PolySia-Systems/PolySia/pull/60/commits/c3d1423ffc27378b66c74f3d5d1b9515274a469b), tree 4accdada31711ab0e5268cb87fb6363b4c22fcb4, separate Helsinki QA app and worker d7be26f743cb, index 5785b8d673dffc51fd2e6906cbe218a337fa3193c95850a8c9f143a7f3e6b7e8, schema 6 Shadow, no signing, worker stopped after qualification for fixtures. Both installed browser exercises and SQL passed. CI failed a wording fixture, updated and verified locally with all 51 operator cases.

**Active B03.2–9.** Wallets owns watch writes, reads and reconciliation. Settings owns the defaults editor and conflict handling formerly in Library. Independent owns versioned controls. Shared owns Forward and Replay starts, evidence, controls, and step reconciliation. Operations owns readiness, maintenance and privacy. Reuse platform query, generated transport, scoped market evidence and the existing public acquisition boundary. Leave protected policy and other workspaces unchanged. Verify interrupted effects, competing readers, typed failures and recovery in installed journeys. On return verified published a779720caf05190ede82a5f727f8b41cd48debc3, tree c1ae94b395eeff1f7e34e44f23bb3d7a57b0dc83. Before commits 4–6 keep one schema delta and reuse existing reports. Local PostgreSQL + browser probes passed on both leader mappings, interrupted Replay substitution, whole allowances and overwritten saves. The first capacity probe raced a transient Retry control. Waiting for the actual period read fixed the test in one correction. Third CI failed at narrow Settings navigation. Corrected menu use, recheck due. Owner corrections on a779720 are mandatory. Shared data owns leader-scoped observation links and exact canonical Replay readback. The domain owns capacity checks across Independent and Builder. Verify identical source IDs on distinct leaders, 2.000400 against 4.00 and an equal-count tape substitution in rendered and independent checks. Include in final review. Writer acknowledges. No new storage for these corrections. A single correction for initial paint and header reflow passed all 75 controlled browser cases. Forward and watch lost replies passed on synthetic PostgreSQL. Replay reservation, match and late receipt verified but the directory page was insufficient for reopening. Direct ID recovery passed. Independent verdict for the correction, human evidence and final qualification remain open.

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
