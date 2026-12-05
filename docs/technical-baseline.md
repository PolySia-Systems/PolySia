# Qualified runtime

| Layer | Selected path | Source of exact artifacts |
| --- | --- | --- |
| Application | Standard CPython 3.14 on Linux x86_64 | [Dockerfile](../Dockerfile), [Python manifest](../pyproject.toml) and [lock](../uv.lock) |
| Execution | Released NautilusTrader 2.x candidate, native Shadow IOC simulation | [Python lock](../uv.lock) |
| Polymarket reads | Compatible official unified SDK for public discovery, wallet identity and public observation | [Python lock](../uv.lock) |
| Workspace storage | PostgreSQL 18 with local Unix socket | [Compose](../compose.yaml), [workspace schema](../polysia/storage_schema.py) |
| Frontend | React, strict TypeScript and prebuilt assets served by Python | [Dockerfile](../Dockerfile) and [npm lock](../frontend/package-lock.json) |

Use the pinned artifact and its API. Default dependency resolution can select Nautilus V1 while V2 is a prerelease. A nightly from the development index is a separate artifact. The V2 wheels used here target standard CPython. Honor the supported host and runtime in the installation guide even if the wheel tag admits other combinations. Refresh official evidence on a justified upgrade and qualify the affected workflow. [Nautilus releases](https://github.com/nautechsystems/nautilus_trader/releases) · [Installation and release channels](https://nautilustrader.io/docs/latest/getting_started/installation/)

Nautilus owns order submission. PolySia owns approved intent, reservation, identity, accounting and reconciliation. The engine's best-effort cache may report in-memory success before durable persistence; it cannot commit workspace financial state or supply complete recovery evidence. Keep ambiguous outcomes fenced until reconciled. The current simulation and PostgreSQL journals supply separate evidence. [Nautilus cache](https://nautilustrader.io/docs/latest/concepts/cache/) · [Architecture](architecture.md#shadow-execution-and-reporting)

Distinguish Nautilus V2, Polymarket Data API v2, market protocol, signing domain and account grants. The adapter's market-protocol support does not imply support for all instruments or the intended wallet's authorization. Scoped order visibility and estimated commissions cannot establish wallet-wide exposure or actual fees. See the [account boundary](architecture.md#public-wallets-and-account-authority). [Tagged adapter contract](https://github.com/nautechsystems/nautilus_trader/blob/09d9233f940a52eeba235063367dc3338cd15313/docs/integrations/polymarket.md)

Nautilus's production guidance qualifies prerelease artifacts for development. Funded use requires the current upstream release assessment, relevant system qualification, and the owner's explicit account, limits, permission, executor and stop conditions. Use [the required repository check](../.github/workflows/ci.yml) for deterministic qualification and a disposable nontrading Helsinki namespace for installed claims. Use [product recovery](recovery.md) for a current-format archive or compatible application update. [Current environment and open gates](project-state.md)
