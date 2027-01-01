# PolySia current state

**Integrated candidate.** The [entry](../frontend/index.html) retains the [approved HTML](../DESIGN.md#verify-the-design-source) and loads the workspace through the existing typed application interfaces. Check [PR 94](https://github.com/PolySia-Systems/PolySia/pull/94) for the exact revision, installed evidence and independent review. Keep sends halted. Candidate checks grant no release or trading authority.

## Current source and continuation

[Protected main](https://github.com/PolySia-Systems/PolySia/commits/main) is integration source. Resolve actual Git revision, [required CI](https://github.com/PolySia-Systems/PolySia/actions), [acceptance scope](acceptance.md#requirement-map) and [runtime](technical-baseline.md) separately. Follow the [storage compatibility rule](recovery.md#match-the-release-before-recovery) before using existing data.

For private operations and account reporting, use the [current outcome map](acceptance.md#private-operations-and-account-evidence) and the [historical account evidence from PR 84](https://github.com/PolySia-Systems/PolySia/pull/84). [PR 93](https://github.com/PolySia-Systems/PolySia/pull/93) records an earlier integration. A successful engineering trial alone does not grant product acceptance. Carry forward only evidence with matching assumptions. Reconcile the current installed receipt, both service images and the independent review before declaring completion.

Use the [ownership map](architecture.md#ownership-and-change-checks) for rule changes, [contract and recovery checks](acceptance.md#change-boundaries) for their evidence, and [the installed update procedure](recovery.md#apply-an-operator-staged-application-update) for application-only compatibility. The generation 2 updater requires matching protected archives and installed tools. Retain the matching tools for earlier generations.

Current supported research includes [scheduled checks](acceptance.md#scheduled-predictions-evidence), [opt-in supplied-recording copies](acceptance.md#automatic-copy-checks) and [dated comparison](acceptance.md#buyer-evidence-and-decisions). Automatic replay requires raw recordings. Selection/copy efficacy and natural coverage unverified.

**Current installation unverified.** Confirm the actual deployment and scope of a current owner authorization before any operation. Checkout, CI and previous receipts grant no external installation, private access, funding, trading or integration authority.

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

The [installed product qualification](acceptance.md#installed-product-qualification) is on hold. Owner sign-in, existing-account reads and funding plans grant no execution rights. Keep operational Live disabled. The [owner flow](../README.md#connect-for-live) separates the verified installation, short-lived signing scope and explicit spending permission. The default private candidate starts halted. Shadow remains optional. A new worker must obtain fresh authority. The installed Windows journey and an independent venue exercise remain distinct evidence requirements. Qualify changes using synthetic accounts with external effects blocked. The schema 16 candidate changes protected files. Application-only rehearsals require a matching schema 16 bootstrap. The previous schema 15 installation requires a separate held transition. See [the stable channel](recovery.md#install-the-stable-channel) before preparing an installation. No public release has been qualified here.

| Gate | Due proof / authority |
| --- | --- |
| Graphical qualification | Apply the [decision and accessibility checks](product-interaction-requirements.md#required-check) to the exact candidate. Qualification in an actual desktop browser with assistive technology, independent review, asset and redistribution rights, owner appearance approval and release approval remain open. |
| Human usability | Verify unaided installation, recovery and research with representative users. Record newcomer comprehension and any assistance separately from automation and agent findings. |
| Natural activity and coverage | Open. Obtain separately authorized bounded observation of eligible entry and exit, longer cadence and attributable correction. Keep [controlled workload evidence](acceptance.md#integrated-foundation-checkpoint) separate. |
| Historical estimates / selection | Missing causal price, depth, inventory and follower receipts limit historical claims; comparable later windows and independent evaluation needed. [Feasibility](api/selection-review.md#historical-feasibility-and-natural-forward) |
| Private account and funded gate | Actual intended provider grant/scope, relevant qualification, explicit account/limits/expiry and permitted executor. No current consent or funded authority. [Account boundary](architecture.md#public-wallets-and-account-authority) |
