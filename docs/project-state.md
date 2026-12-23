# PolySia current state

## Current source and continuation

[Protected main](https://github.com/PolySia-Systems/PolySia/commits/main) is integration source. Resolve actual Git revision, [required CI](https://github.com/PolySia-Systems/PolySia/actions), [acceptance scope](acceptance.md#requirement-map) and [runtime](technical-baseline.md) separately. Fresh schema 14 ([source](../polysia/storage_schema.py)); older stores stay on matching release/recovery tools.

Current supported research includes [scheduled checks](acceptance.md#scheduled-predictions-evidence), [opt-in supplied-recording copies](acceptance.md#automatic-copy-checks) and [dated comparison](acceptance.md#buyer-evidence-and-decisions). Automatic replay requires raw recordings. Selection/copy efficacy and natural coverage unverified.

**No current Helsinki installation verified:** owner reports return to a pre-installation snapshot. Earlier receipts are revision-specific. Public exercise consumed; prior schema/recovery permissions do not extend to a new change. Resume only a current owner-authorized mission. Checkout, CI or old approval grants no external installation, private access, funding, trading or integration authority.

## Verify an authorized installation

Follow [Connect and verify](../README.md#connect-and-verify) using actual authorized Compose project, directory and port. Compare both service revisions and image IDs to protected release receipt; status and readiness are not financial progress.

```sh
python3 tools/ops.py status --json
for service in app shadow-worker
do
  docker compose exec -T "$service" cat /app/polysia/release.txt
  docker inspect --format '{{.Image}}' "$(docker compose ps -q "$service")"
done
```

[Recovery](recovery.md) · [API and runtime](architecture.md) · [Operating limits](architecture.md#decision-rights)

## Open gates

| Gate | Due proof / authority |
| --- | --- |
| Graphical qualification | Exact successor, required interaction/quality, independent review, real device/assistive checks, asset rights and owner appearance/release approval. |
| Human usability | Actual representative unaided installation, recovery and research task comprehension; no substitution by browser or agent. |
| Natural activity and coverage | Separately authorized bounded observation of eligible entry/exit, longer cadence and attributable correction. Earlier sampled polls saw no eligible entry; [controlled workload](acceptance.md#integrated-foundation-checkpoint) not general provider proof. |
| Historical estimates / selection | Missing causal price, depth, inventory and follower receipts limit historical claims; comparable later windows and independent evaluation needed. [Feasibility](api/selection-review.md#historical-feasibility-and-natural-forward) |
| Private account and funded gate | Actual intended provider grant/scope, relevant qualification, explicit account/limits/expiry and permitted executor. No current consent or funded authority. [Account boundary](architecture.md#public-wallets-and-account-authority) |
