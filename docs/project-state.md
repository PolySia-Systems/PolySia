# PolySia current state

## Current source and continuation

[Protected main](https://github.com/PolySia-Systems/PolySia/commits/main) includes [05B](https://github.com/PolySia-Systems/PolySia/pull/64), [the audit](https://github.com/PolySia-Systems/PolySia/pull/65), [Design](https://github.com/PolySia-Systems/PolySia/pull/66) and [Block 06 Discovery](https://github.com/PolySia-Systems/PolySia/pull/67). [Fresh schema](../polysia/storage_schema.py) is 13. Keep schema 12 stores on their matching release and tools. Use the [qualified runtime](technical-baseline.md). Check the actual branch and [CI](https://github.com/PolySia-Systems/PolySia/actions) separately from [acceptance](acceptance.md#requirement-map).

Current scope is decision consistency and local feedback before further Block 06 work. The owner authorized isolated nontrading checks and draft publication with CI. [Block 06 obligations](acceptance.md#evidence-by-decision) and [interface release gates](acceptance.md#interface-qualification) remain open. The bounded public exercise is consumed. Prior schema and recovery permissions do not extend to a new change. No external installation, private access, funding, trading or merge.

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
