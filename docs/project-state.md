# PolySia current state

## Current source and continuation

[Protected main](https://github.com/PolySia-Systems/PolySia/commits/main) includes [05B](https://github.com/PolySia-Systems/PolySia/pull/64) and the [completed audit](https://github.com/PolySia-Systems/PolySia/pull/65) at `a952a6b`. Both are closed. Fresh workspaces use schema 12. A branch or draft is a proposal. Check the [runtime and locks](technical-baseline.md) and [acceptance limits](acceptance.md#requirement-map).

The [interface draft](https://github.com/PolySia-Systems/PolySia/pull/66) carries forward the deferred appearance work. [Discovery → Builder and Wallets recovery](acceptance.md#interface-qualification) records independent slice review, delegated design approval for propagation and follow-up checks. The 21 December corrections cover control attribution, executable example terms, composition enforcement, returns and how the first visible frame shows risk and recovery. The [draft checks and review](https://github.com/PolySia-Systems/PolySia/pull/66) bind results to their candidate. Human evidence, rights clearance, the asset decision and final acceptance remain separate. Isolated installation requires separate authorization. No private, funded, Live, merge or 06 authority.

No current Helsinki installation is verified. The owner reports a return to a pre-installation snapshot. Earlier release receipts describe their tested revisions only. Resume work solely from a current owner assignment. A checkout, test result or prior assignment grants no access, installation, trading or integration authority.

## Verify an authorized installation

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

## Open gates

| Gate | Owner and trigger |
| --- | --- |
| Graphical qualification | Qualify each successor against interaction and quality requirements in an authorized assignment with independent review and required owner approval. |
| Human usability | Installation, recovery and research task comprehension remain unobserved by representative users. Record actual human outcomes separately from agent and browser checks. |
| Natural activity and coverage | A separately assigned bounded public observation can verify a natural eligible entry and exit, longer cadence and an attributable provider correction. Twelve sampled independent Shadow polls observed no eligible entry. Use the [controlled workload evidence](acceptance.md#integrated-foundation-checkpoint) only within its tested envelope. |
| Historical estimates | Public samples lacked causal price, depth and follower receipts for historical fill claims. [Coverage limits](api/selection-review.md#historical-feasibility-and-natural-forward) |
| Private account and funded gate | Provider support, relevant qualification and explicit authority for the intended wallet and limits are due before private or funded execution. [Account authority](architecture.md#public-wallets-and-account-authority) |

Actual consent and funded execution require separate authority and qualification.
