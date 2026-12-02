# PolySia — current project state

**Plan:** 2.0 — Greenfield Final
**Prepared:** 2026-12-02
**Product status:** M0 independently accepted for its scoped foundation. M1 owner-accessible discovery and editable drafts in qualification.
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

**ID:** M0 — Fresh foundation and decisive proof
**Owner:** Coordinator, with bounded engine and runtime execution packets.
**Status:** Scoped M0 accepted after independent review. See [M0 record](reviews/m0.md).
**Base / candidate revision:** 6802ad4342bb50f7d20b736133b4a3cee1471b25 → 802ffee6593f94f1bc751b5eeb1448f817bf9e53 (M0).
**Acceptance:** G00; applicable portions of Q02, A12, A18 and A19
**Scope:** Actual target and instructions; exact V2/Python 3.14/PostgreSQL 18 pins; official SDK public read; separate Nautilus adapter metadata; tiny engine-backed simulation; basic persistence; real observation/check/review/resume loop.
**Excluded from M0 completion:** Complete product, all account routes, full financial recovery, brand approval, funded trades, paid ingestion and every optional skill.
**Allowance:** Use Master Plan defaults; record actual start, time/consumption accounting and any justified adjustment before the investigation.
**Next action:** Integrate the accepted foundation using the required check. Continue qualifying the M1 browser journey in its own test namespace and record the candidate, repeatable browser checks and review. The latest M0 deployment is /opt/polysia-dev/current. On the host run python3 tools/ops.py status --json from that directory.
**Next product outcome:** M1 real discovery → trader inspection → saved selection → saved/editable draft and faithful preview.

The M0 [runtime](tasks/m0-runtime.md) and [engine](tasks/m0-engine.md) probes passed on Helsinki, including a simulated fill with no venue submission. On the exact candidate the database retained its predeployment data and the isolated failed write returned SQLSTATE 23505 with rollback. See [candidate CI](https://github.com/PolySia-Systems/PolySia/actions/runs/46911748548) and [blocked sample CI](https://github.com/PolySia-Systems/PolySia/actions/runs/46911881844). A documentary version check is not an M0 pass. If a capability is blocked, record the precise failed step and proceed only with independent work on verified foundations.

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
| M3 | Intended existing wallet/account type and supported authorization route | Prove the intended account, rather than a convenient substitute |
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
