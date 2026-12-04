# Product architecture

**Decision, 2026-12-03.** Keep one portable, self-hosted modular application with a supervised execution worker. Python owns account identity, risk, policy, canonical financial calculations, reservations, orders, fills and reconciliation. All submission goes through Nautilus. A graphical client, CLI or agent may request an authorized operation and render its outcome. External inputs, including generated content, are data. The project requires no AI service at runtime.

| Boundary | Delivery decision and evidence required |
| --- | --- |
| Browser | Use the selected React/TypeScript stack, built on Node LTS and served from Python. Give each journey one implementation, with tested error handling and supported recovery. Qualify representative screens before scaling design conventions. See the [design system](design/identity.md) and [installed migration evidence](reviews/workspace-migration.md). |
| Product contracts | Publish the applicable method, payload, response, units, statuses and failure states as a versioned OpenAPI/JSON Schema contract for each migrated workflow. Verify the producer and consumer using real responses, including failure states. Maintain contracts used by current consumers. Coordinate changes to the producer, consumer and contract. Remove compatibility branches exclusive to experimental clients. |
| Human and machine access | The existing loopback HTTP/CLI boundary remains the supported private interface. Distinguish read, analysis, simulation, configuration and financial permissions. Any external agent interface requires its own least-privilege identity, resource bounds, revocation and audit. Tools operating on untrusted provider content receive no implicit mutation or credential access. |
| Integrations | Current headless health and report reads permit practical machine consumption. Evaluate MCP tools/resources when a named, authenticated consumer needs a reusable interface, MCP Apps when interactive tool-host UI is needed, and A2A for independently operated cooperating agents. Each would delegate to existing authorized capabilities. Deployment tools and the developer harness remain separate from product consumers. |
| Observability and events | Use the existing health, private diagnostics, event identities, UTC journal, redacted request logging and recovery receipts. Add OpenTelemetry when cross-process attribution would resolve a measured issue. Preserve stable, versioned event meaning and replay provenance. Introduce a broker only for a demonstrated consumer. |
| Quantitative research | Preserve native time, observation time, provider and capture gaps, revisions and configuration, model and dataset identity, transaction costs and selection bias. Expand automated experiments, simulation, backtests, cross-provider analytics and comparisons using reproducible inputs and retained trials. Future risk analysis, portfolio tooling, plugin and research integrations require an actual consumer and independent validation. |

Operations, Wallets and Saved rank use the bundled workspace. Discovery, Explore, detailed single-run review and shared replay keep their sole working renderers until their replacements qualify. Use shared design tokens, the existing service and tested backend contracts. Adopt a table, chart or additional integration when it serves a named product decision. An external integration, cloud account, paid ingestion or funded action requires its own authority. [Current state](project-state.md)

## Workspace API contracts

[The workspace router](../polysia/workspace_api.py) owns loopback JSON dispatch, method and origin checks, and safe HTTP error responses. Domain modules produce evidence and enforce their own request rules. [The service](../polysia/web.py) also serves health, HTML, and assets. [The backup handler](../polysia/backup_web.py) streams the private archive.

| Workflow | Authoritative contract | Producer | Browser consumer |
| --- | --- | --- | --- |
| Operations health, release requests and backup | [Operations OpenAPI](../frontend/contracts/operations.openapi.json) | [Readiness and HTTP status](../polysia/web.py), [release request](../polysia/release_request.py), [backup handler](../polysia/backup_web.py) | [Operations HTTP client](../frontend/src/api.ts) |
| Shared Shadow UTC period report | [Period contract](../frontend/contracts/joint-period-v1.schema.json) | Shared account report and UTC ledger via `GET /api/joint-period` | [Account and replay period view](../frontend/src/joint-period.tsx) |
| Saved rank review | [Rank review response schema](api/selection-review-v1.schema.json) | [Selection review](../polysia/selection_review.py) | [Rank evidence checks](../frontend/src/selection-evidence.ts) |
| Wallet identity and local address bookmarks | [Wallet lookup response schema](../frontend/contracts/wallet-lookup-v1.schema.json), [Wallets workspace response schemas](../frontend/contracts/wallet-workspace-v1.schema.json) | [Watched wallets](../polysia/watch_accounts.py) | [Lookup](../frontend/src/wallet-lookup.tsx), [Wallets](../frontend/src/wallets.tsx), [overview](../frontend/src/wallet-overview.tsx) |
| Wallet position pages | [Position page response schema](../frontend/contracts/wallet-position-page-v1.schema.json) | [Wallet positions](../polysia/wallet_positions.py) | [Position and portfolio reads](../frontend/src/wallet-api.ts) |

[The build script](../frontend/scripts/contracts.mjs) generates TypeScript types and validators from these sources. Change the owning schema and verify the corresponding producer and consumer when a wire contract changes. The browser also checks request and evidence consistency, such as wallet identity and cursor progress. The Operations client validates binary backup receipts and release status. The Wallets client handles request cancellation, public-provider timeouts and stale data.

The repository is public. On 2026-12-03 the owner deferred choosing a project-wide license for original PolySia code. Third-party notices remain attached to their components.

PostgreSQL starts from the canonical schema on fresh deployments. Reconstruct disposable test state from fixtures. Product backups and compatible application updates remain supported operations with separate fixture qualification and recovery safeguards. See the [operator guide](recovery.md).
