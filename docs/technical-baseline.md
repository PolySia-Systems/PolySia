# PolySia technical baseline

**Document version:** 2.0 — Greenfield Final
**Documentary check:** 2026-12-02
**Execution status:** No target-host installation, integration, or runtime acceptance has been performed by preparing this document.

## 1. Starting decisions

Use the official unified Polymarket Python SDK with **NautilusTrader V2**, **standard CPython 3.14**, and **PostgreSQL 18** as the initial implementation baseline. These are branch-level decisions. Resolve the appropriate released artifacts and maintenance versions during phase zero, test the actual combination, and record exact pins in the repository.

NautilusTrader is the default development foundation for execution and simulation. Prefer its useful existing capabilities over recreating generic trading infrastructure. Treat labels such as "experimental" or "stable" as prompts to identify specific uncertainty, not as evidence of capability or failure. Compare reuse with the actual alternative, including that alternative's untested behavior and implementation/maintenance cost. Resolve decision-changing uncertainty with the smallest permitted representative experiment when practical; respect concrete upstream restrictions.

The engine does not replace PolySia's leader discovery, copy policy, account permissions, capital allocation, product interface, or complete financial reconciliation. Establish one authoritative order-submission route and an explicit boundary between product policy and engine mechanics.

Do not silently substitute NautilusTrader V1 or switch runtime/database major branches merely because a newer major exists. A material baseline change requires decision-changing evidence, a bounded comparison and independent review against product requirements. The coordinator may approve and record that technical change within the authorized development scope. Owner approval is needed when it changes product scope, financial authority, irreversible external effects or the authorized resource/cost boundary; routine technical decisions within that scope do not require renewed permission.

## 2. Observed versions, not permanent promises

| Component | Official information observed on 2026-12-02 | Execution rule |
| --- | --- | --- |
| NautilusTrader V2 | Latest published V2 RC shown: **2.0.0rc10**, released **2026-11-30**. [N1, N2] | Recheck published V2 releases at setup; select and pin the newest suitable released artifact. |
| NautilusTrader non-prerelease | **1.231.0**, released **2026-08-02**, remains the default non-prerelease package; its package classification is Beta. [N3] | A default resolver result is not compliance with the V2 baseline. |
| CPython 3.14 | Latest maintenance release observed within this branch: **3.14.10**, release page dated **2026-10-25**. [PY1, PY2] | Use standard CPython 3.14 with the current supported patch after compatibility verification. |
| PostgreSQL 18 | Current patch listed: **18.7**, released **2026-11-12**. [DB1, DB2] | Use the current supported 18.x patch; test drivers, migrations, and recovery. |

"Latest released," "latest non-prerelease," and "branch head/development build" are different selections. A Git branch head is not a release. Resolve freshness from current official release evidence and identify the exact artifact selected.

Check versions at initial setup and deliberate upgrade milestones. Once a milestone has begun, its verified pins govern reproducibility. Do not automatically upgrade dependencies at every session restart. Urgent security or compatibility changes are evaluated as explicit changes with proportionate regression checks.

Record package origin, exact version, artifact/hash where available, runtime and platform, relevant documentation revision, and dependency lockfiles. Prefer a released binary wheel for the supported host. A source build needs a concrete reason and recorded toolchain; it is not the default solution to an unexplained install failure.

## 3. Installation and documentation traps

Current Nautilus installation documentation describes V2, but plain `uv pip install nautilus_trader` selects V1 while V2 remains prerelease. An explicit V2 prerelease selection or exact version pin is necessary. Validate the installed `nautilus_trader.__version__`; copying a V2 example into a V1 environment is not a meaningful compatibility test. [N4]

The Nautech package index also publishes development wheels. An unbounded `--pre` selection there can choose a development build rather than a released RC. Choose the source index and exact artifact deliberately. [N4]

| Layer | Documentary evidence | Required local verification |
| --- | --- | --- |
| Python | V2 package metadata requires Python `>=3.13,<3.16`; CPython 3.14 wheels are published. [N2] | Interpreter executable, exact patch, ABI, virtual environment, dependency resolution, and imports. |
| Supported Linux host | Current guide lists Ubuntu 22.04+ on x86_64/ARM64 and asks for glibc 2.35+. [N4] | Actual OS, architecture, libc, wheel selection, and runtime startup. |
| Wheel compatibility tag | rc10 Linux wheels are tagged `manylinux_2_34`; this differs from the guide's stated platform floor. [N2] | Satisfy the documented supported environment; a wheel tag alone does not expand tested support. |
| Python build | Published CPython 3.14 wheels use `cp314`, not an established free-threaded support claim. [N2] | Start with standard CPython; free-threaded/JIT experiments need a demonstrated benefit and separate evidence. |
| API examples | `latest` documentation can change independently of a pinned package. | Match examples to the selected artifact; verify imported symbols and exercised methods. |

Documentary compatibility is necessary evidence, not proof of installation or integrated behavior. Resolve conflicting documentation against the selected artifact and actual supported host. Record an unresolved discrepancy without inventing a successful result.

## 4. Polymarket boundary and compatibility

Keep these version axes separate: **NautilusTrader V2**, **Polymarket market protocol v1/v2**, **CLOB service versions**, and **signed-order domain versions**. Current adapter documentation covers execution/reconciliation for both CTF and Protocol V2 markets; it does not establish support for every product or account route. Combo execution remains unsupported in that guide. [N5]

Before enabling an account-dependent capability, verify the actual market identifiers, protocol, wallet/signature route, signer, funder, permissions, and installed adapter behavior. Public discovery and synthetic tests must remain independent of missing trading credentials.

Current documentation describes Deposit Wallet session signing, session-scoped order/fill visibility, and limitations on wallet-wide positions. Newly created session credentials do not automatically expose orders from another session. Commission reports may use metadata estimates; builder attribution is fixed. Protocol V2 approvals also have route-specific restrictions. Verify how these limitations affect the selected integration before choosing a remedy. [N5]

Maintain a compact capability record for the exact installed release. Treat current documentation as a claim to verify where it affects the selected journey. Do not infer customer onboarding, full-wallet accounting, actual fees, or funded-order readiness from a successful import or connection.

## 5. PostgreSQL and durable financial state

Current Nautilus cache documentation exposes both `PostgresCacheConfig` and `RedisCacheConfig`. Evaluate the Postgres backend before introducing an additional database service. Support in mutable documentation still requires confirmation in the pinned artifact. [N6]

Engine cache persistence is explicitly best effort: an in-memory update and command dispatch may succeed despite a persistence failure. Error-triggered shutdown is delayed and does not roll back an operation. Cache restoration is not a complete financial event archive. [N6]

PolySia must durably establish approved intent, capital reservation, and stable submission identity before admitting new exposure. Provider evidence establishes external execution; reconcile it into product records. Do not equate engine-cache success with durable financial commitment, and do not retry an uncertain order as a new action.

One PostgreSQL service may serve application records and a verified engine cache, with clear schema/database ownership and migrations. This is a starting simplification, not a proven concurrency or recovery design. Verify the actual driver/backend combination, restore process, and failure semantics. Add another store only for a demonstrated need.

## 6. Phase-zero integration proof

The coordinator assigns a finite effort/time allowance and a **cumulative no-progress budget** in the current repository task record before the spike. The allowance includes delegated investigations and repeated attempts; changing sessions or agents does not reset it. Record the questions capable of changing the decision and the stop condition.

| Proof | Minimum useful evidence | What it does not establish |
| --- | --- | --- |
| Install and identify | Reproducible V2 install on the selected CPython 3.14 host; exact versions, origin, dependencies, and successful imports. | Production suitability or feature correctness. |
| Official SDK public read | Pin the compatible published polymarket-client release; call a public SDK method without signing credentials on Helsinki. Record method, request scope, UTC observation time and actual response identity or count. | A separate required proof from the Nautilus adapter, with no order path or trading authority. |
| Adapter/API fit | Actual installed Polymarket adapter loads representative public market metadata using the supported API; protocol/identifier mapping is inspectable. | Trading permissions or complete data coverage. |
| Synthetic execution | A small controlled input produces a simulated order lifecycle, fill/result, and attributable output through the selected engine. | A venue fill; a dry-run connectivity check is not sufficient. |
| Persistence | PostgreSQL 18 connection, minimum migrations, saved state surviving restart, and a controlled write-failure observation. | Complete financial recovery under every failure. |
| Product/engine boundary | An approved synthetic copy intent maps to the engine and back without competing submission authorities or bypassing product controls. | Completion of the full copy-trading product. |
| Handoff | A fresh session can identify pins, repeat the probe, read evidence, and continue the next task from the repository. | Unattended agent survival after client/server interruption. |

Complete the small harness proof defined by Master Plan G00, including adoption of an accepted task revision and independent review of a representative deficient result. Record this as harness evidence, not application acceptance.

Use controlled fixtures and bounded public requests. Simulated actions must not reach funded submission routes. Record commands, relevant sanitized outputs, expected/observed results, and the candidate code revision. A failed step receives a failure class and smallest useful next experiment; avoid repeatedly rebuilding the same environment without new evidence.

The coordinator records one outcome: **proceed**, **proceed with an explicit bounded limitation**, or **block the dependent capability with a precise reason**. Continue independent product work when feasible. Do not implement two substantial engines to answer a narrow integration question.

If the allowance is exhausted, summarize the concrete gap, evidence, attempted remedies, and alternatives. A custom engine, permanent fork, or major baseline replacement needs a reviewed decision on total implementation and maintenance cost. Unresolved upstream behavior is not “fixed” by bypassing an acceptance requirement.

## 7. Release candidate and funded use

Nautilus maintainers currently advise against release candidates and development wheels for production environments controlling real capital. Preserve that qualification in the runtime record. It does not prevent integration, replay, simulation, or Shadow development on V2. [N4]

Funded use has a separate gate: current upstream release status, exact-version evidence, relevant system-level financial/recovery acceptance, unresolved risks, and the owner's explicit operational authorization. Passing a small spike does not override the maintainer's qualification or authorize a trade. A production decision involving an RC requires a separate explicit decision; the development baseline does not provide it.

Before that gate, recheck whether a suitable V2 final release exists and assess the controlled upgrade. Do not make unrelated product development wait for a future release. Do not claim that public observation, simulated fills, dry-run checks, sandbox results, and production fills are interchangeable evidence.

## 8. Sources and evidence limits

These official primary sources support the dated documentary observations above. Retain the observation date and refresh decision-relevant claims when their milestone begins. Mutable `latest` documentation is not certified as an exact match for rc10; verify the required APIs and behavior against the selected pinned artifact during M0.

- **N1:** [NautilusTrader rc10 release](https://github.com/nautechsystems/nautilus_trader/releases/tag/v2.0.0rc10); [official release overview](https://nautilustrader.io/open-source/).
- **N2:** [NautilusTrader 2.0.0rc10 package metadata, files, and provenance](https://pypi.org/project/nautilus-trader/2.0.0rc10/).
- **N3:** [NautilusTrader package and release history](https://pypi.org/project/nautilus-trader/).
- **N4:** [NautilusTrader installation and release-channel guidance](https://nautilustrader.io/docs/latest/getting_started/installation/).
- **N5:** [NautilusTrader Polymarket adapter](https://nautilustrader.io/docs/latest/integrations/polymarket/).
- **N6:** [NautilusTrader cache and persistence behavior](https://nautilustrader.io/docs/latest/concepts/cache/).
- **PY1:** [Python 3.14.10 release](https://www.python.org/downloads/release/python-31410/).
- **PY2:** [Python released versions](https://www.python.org/doc/versions/).
- **DB1:** [PostgreSQL versioning and supported branches](https://www.postgresql.org/support/versioning/).
- **DB2:** [PostgreSQL 18.7 release notes](https://www.postgresql.org/docs/18/release-18-7.html).

This document provides a source-backed starting decision and a verification contract. It does not certify target-host access, working credentials, runtime compatibility, account authorization, measured latency, financial correctness, profitability, or completion of any product acceptance test.

## Frontend build baseline

The owner selected the frontend stack in the Master Plan on 2026-12-03. The frontend manifest and npm lock own exact artifacts. The Dockerfile pins the Node LTS build image and the existing Python/PostgreSQL runtime. Verify a clean Linux install, strict type check, production build, served asset paths, accessibility and installed browser behavior on Helsinki. Declare migrated surfaces in the acceptance index after review. [Vite](https://vite.dev/guide/), [Node releases](https://nodejs.org/en/about/previous-releases), [official shadcn Vite integration](https://ui.shadcn.com/docs/installation/vite).
