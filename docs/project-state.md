# PolySia — current project state

**Plan:** 2.0 — Greenfield Final
**Updated:** 2026-12-03
**Product status:** Running Shadow release on Helsinki with public three-family discovery, saved drafts, watch-only accounts, single-strategy simulated copying, two-strategy shared replay, UTC holdings/settlement reports and operator backup/recovery. The wider M3/M5 scope and funded M4 remain open.
**Current stage:** Laptop implementation and Helsinki qualification.

This is the active state entry point. Keep current decisions, actionable facts and links here; move completed task details to their task records without removing evidence.

## 1. Actual execution target

| Field | Current value |
| --- | --- |
| Repository URL / root | https://github.com/PolySia-Systems/PolySia ; local development checkout |
| Main branch and active revision | Protected main. See task branch and Git history for candidate identities. |
| Execution host / OS / architecture | Helsinki test host, Ubuntu 26.04 LTS x86_64; SSH, Git and Docker verified |
| Selected agent client/version and model | Local Codex. Project preferences in .codex/config.toml and both role files. |
| Effective instruction sources | Owner instructions, global guidance, repository AGENTS.md and scoped role instructions |
| UI access route / observation tool | SSH to the designated test host; loopback port 18765. Chromium observed /operations and /health. |
| Runtime/dependency locks | Dockerfile and compose.yaml image digests, pyproject.toml and uv.lock. See [runtime evidence](tasks/m0-runtime.md). |
| Database / migration identity | PostgreSQL 18.7, schema 1; restart and forced failed transaction verified. |
| Skills/plugins installed | Local Addy workflows, UI/UX Pro Max, Impeccable and Playwright discoverable; record representative use at the relevant milestone. |
| Test/review resource isolation | Private Compose projects, distinct database volumes and loopback ports. Local agents share laptop privileges. |
| CI / trusted integration enforcement | PR + required Repository check from GitHub Actions, administrator enforcement, zero required GitHub approvals; separate candidate review is procedural. |
| Funded trading authority | None established by this package |
| Paid data/background consumption | None established by this package |

Record nonsecret identity and access references only. Secret values, database contents and private account exports do not belong in this file.

## 2. Current task

**Primary assignment.** The owner adopted the [Section 8 execution runbook, revision 2.0](tasks/section-8.md). Deliver an installed Predictions strategy from selection through simulated entry, reduction, settlement and attributable reporting. Independent/shared portfolios, fault recovery and the Live prerequisites each retain their own acceptance gates. The acceptance index holds the earlier milestone evidence.

The executor owns the retained-run directory and the bounded comparison of native execution routes on the pinned engine (B). The coordinator owns public-evidence qualification (C), the shared policy and schema contracts, integration and release. A separate Sol executor owns [project hygiene](tasks/project-hygiene.md). Both acknowledged the priority transition on 3 December. Consequential candidates require fresh Astra review. The common scenario starts with `tests/fixtures/shadow-cycle.json` and the existing shared replay cases, then tests a fresh public sale, an unknown position basis, overlap and a restart at the durable intent boundary.

**Execution ownership.** The original hygiene agent stopped at quota. Its Sol successor completed the runtime packet on `0189b9b`: 71 isolated backend cases passed, nine HTTP comparisons matched, and the scoped QA resources were removed. The [runtime PR](https://github.com/PolySia-Systems/PolySia/pull/38) passed required CI and awaits independent disposition. F05/F06 belong to schema migration and recovery. The [hygiene ledger](tasks/project-hygiene.md) retains the other findings. The core executor delivered `dcdfe63` (four sale-policy and 20 earlier cycle tests passed) and owns shared-account integration. The UI executor continued at `8bbb5ce` and owns installed Builder qualification. The coordinator owns public ingestion, schema compatibility and release. Authority and owner data remain unchanged by a role handoff.

**Public-input policy (C7–9).** On Helsinki the pinned SDK paged two independently selected weekly-volume leaders twice (15 rows per page). Samples contained 49 trades, one merge and ten redemptions, with eight groups of trades tied at second precision. The continued cursors still had further history. Two position pages supplied current holdings without a verified earlier inventory. A separate public SELL sample returned ten trades. Two were cross-checked against the appropriate wallet activity, with matching wallet, transaction, condition, asset, shares and price (11.5 at 0.006 and 92.5 at 0.003). Both were already 41 seconds old on receipt and therefore ineligible for the existing 30-second gate. Two requested binary book batches returned no books. An empty response supplies no executable depth. None of these probes activated a run.

The pinned [activity model](https://github.com/Polymarket/py-sdk/blob/b93b8ab4ffcd0de28228f40fe1430309ab74e987/src/polymarket/models/data/activity.py) provides a trade and wallet identity, without a prior holding, order identifier, lot identifier or execution index. The candidate policy for D is one fixed-cost entry per outcome followed by a request to exit the remaining copied shares on a strictly later, independently eligible sale in that outcome. Fills depend on actual fresh bid depth, constraints and remaining follower inventory. Split or repeated trades must never multiply the entry cap or permit overselling. Same-second ambiguity, unresolved identity, incomplete required evidence and missing executable sides have explicit no-entry/no-execution cases. Exit-on-sale is a separately declared template, with independent review and a real product lifecycle still due. Existing saved policies retain their original meaning.

**Market failure isolation (F17).** In the isolated Helsinki PostgreSQL test, a single unavailable market aborted the baseline poll. With the candidate, all 22 activity rows remained visible, the unavailable market was reported, and a second market received a native simulated fill. All five cold-burst tests passed in 33.539 s. A failure of the initial wallet read still closes fresh entry eligibility. The forward workload, isolated settlement and complete versioned sale template have their own remaining checks.

**M3 access** The [account decision](tasks/m3-account.md#existing-account-authorization) records real public Deposit Wallet observations and independent review of private access options. The optional key-based observer is outside owner onboarding. Private order access and revocation remain unverified. Complete historical corrections, sustained monitoring and funded M4 remain open.

**Resume** Helsinki owner application and worker both run protected release `b7506964e9e8bff34bb83a6f8b54883a5b82132f` in Shadow mode. The installation retained the original database and passed a read-only owner wallet journey. Use the private owner tunnel on 18765. The host retained the previous image and both [immutable operator directions](reviews/workspace-migration.md#owner-installation-and-return). The [public poll report](reviews/shadow-observation-coverage.md) passed independent Helsinki qualification. Protected PR 35 integrated the report at 442a7fd. A fresh reviewer rejected two directory candidates for stale status and lost keyboard focus. Final candidate 9a55a4e passed independent review and integrated in [PR 39](https://github.com/PolySia-Systems/PolySia/pull/39) at f018c28. The reviewer reconciled a real retained report behind 53 newer runs in Edge at 390 and 1366 px, checked same-run 503 recovery and focus, and compared the API and CLI over 57 rows. The coordinator separately passed both browser regressions on Helsinki. Installation is tracked separately.

## 3. Accepted planning decisions

| ID | Decision and basis | Change condition |
| --- | --- | --- |
| D01 | Fresh repository, application database, environment baseline and agent sessions | Changes must remain within the authorized project resources and scope; external financial state has its own authority and records |
| D02 | Reuse newest suitable released NautilusTrader V2 as the default for development/Shadow | Decision-changing evidence, bounded remedies/comparison, total ownership cost and independent review justify a recorded technical change |
| D03 | Standard CPython 3.14 and PostgreSQL 18; current compatible maintenance patches at setup | Actual incompatibility or material benefit justifies a reviewed baseline change |
| D04 | Repository is project authority; operational financial records and secrets use their proper stores | No alternative project backlog or private-model-only decision record |
| D05 | Main coordinator, bounded executor and fresh-context reviewer using the selected client's supported orchestration | Change only for demonstrated coordination or throughput need |
| D06 | Selected task-triggered skills; full skill content stays in packages, routing in AGENTS | Add/change for concrete missing capability and representative evidence |
| D07 | First useful product is public-data discovery and a durable draft; complete scope remains in Master Plan | Explicit scope change, never silent declaration that the first screen completes the product |
| D08 | Engine release qualification, project correctness, user usefulness and economics are separate judgments | New evidence updates the relevant judgment only |

These are planning decisions, not claims that an implementation works. The coordinator can make evidence-backed technical changes within the authorized scope after the required independent review and record them in the owning contracts. Ask the owner only when the change crosses an external-action, financial-authority, product-scope or authorized-cost boundary. Keep this index aligned with the Master Plan.

## 4. Owner dependencies by when they are needed

| Needed by | Input | Why / who acts |
| --- | --- | --- |
| Before actual M0 | Repository and Helsinki development target supplied | Verified through GitHub and SSH |
| Before target changes | Routine development/installation on the designated test host authorized | No new owner input required |
| M0 observation | A supported browser route to the installed app | Executor configures an authorized local/tunnel route; SSH alone is not evidence |
| First UI feedback | Owner tries the delivered journey and reports confusion/preferences | Human usability evidence; pending feedback does not block unrelated work |
| M0/M1 feasibility, when decision-changing | Intended existing-account wallet type/connection route, nonsecret facts only | Establish before a foundational account-specific commitment; if unknown, record the gap and continue independent work |
| M3 private access | Provider grant compatible with the intended Deposit Wallet and authorized read scope | Engineering tracks provider support. Owner participation becomes necessary only for a demonstrated, appropriately scoped consent flow. |
| M4 | Exact account, numeric financial limits, allowed operations, stop/expiry conditions and permitted executor | Each value requires explicit current scoped authorization; this package grants none |
| Optional later | Domain, Cloudflare, Goldsky or other paid-service scope/allowance | Required only when a chosen feature actually needs it |

## 5. Handoff update fields

At each meaningful handoff replace the active-task section with current facts, including:

- Base/candidate/integrated revision and the intended branch/worktree.
- Commands that were run, observed outcomes and links to the scoped task/reviewer records.
- Acceptance IDs satisfied for their stated scope and unresolved critical/optional gaps.
- Running processes, data-collection gaps and any real external obligations; never assume none after actual live work.
- Consumed/remaining allowance, blocker class/owner and smallest next action.
- Changed decisions, exact dependency/capability pins and relevant environment differences.

The Helsinki development stack runs on loopback with persistent application storage. No funded operation or paid ingestion has been authorized. Record actual processes and obligations as they arise; a repository status does not establish an account's external financial state.
