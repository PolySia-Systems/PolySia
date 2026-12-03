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

**M1 product candidate** `205491f41b4a5a48f98c9b6b7c126c0845ce18ef` passed independent review in isolated Helsinki QA. See the [M1 evidence and finding](reviews/m1.md). M0 acceptance is recorded in [the foundation review](reviews/m0.md).

**M2 product candidate** `d77ef80e73b19d19e17e44314dd8fd26fcfc90e7` passed independent review for the bounded nontrading copy cycle. See [the review](reviews/m2.md) and [operating commands](tasks/m2-shadow.md).

**Supervised runner** Independent [process isolation and recovery evidence](reviews/m2-supervised-match.md) covers native matcher termination, timeout and independent sibling progress. Cold start can require a retry.

**Accepted subsets** M3 public account viewing and M5 logical backup/restore passed independent review at `67fe0add32f27cd8a830fefe54d44fed500beacd`. See [watch and recovery evidence](reviews/watch-recovery.md).

**M5 accepted subsets** The real three-family discovery journey, comparison, budget handoff, outage recovery and UTC cash export passed independent review at `84526198897953c2a4ab2c85732ee1ef99a16f89`. See [the scope and evidence](reviews/m5-discovery.md).

**Public identity** The signer-to-trading-wallet lookup and its outage/overlap handling passed [independent review](reviews/m3-identity.md).

**Shared replay** Two saved v1 drafts can share simulated capital and available depth in a bounded operator replay. The [independent review](reviews/m5-joint-shadow.md) includes database restart, restore and recovery isolation.

**Owner backup** Browser download and independent CLI restore passed [independent review](reviews/m5-owner-backup.md).

**Application updates** Owner-requested, operator-qualified application replacement and recovery passed [independent review](reviews/m5-release.md).

**Workspace design** Operations and navigation passed [browser and independent design review](reviews/m5-workspace-design.md).

**Owner replay and public observation** The installed [shared-account UI](reviews/m5-joint-owner-ui.md) and a bounded [public observation through zero-payout settlement](reviews/m5-forward-observation.md) passed independent review. The collection task finished with supervision off.

**Financial reporting and replay** [Historical UTC holdings](reviews/m5-period-holdings.md) and [reuse of stored observations](reviews/m5-replay-source.md) passed their bounded independent reviews.

**Public wallets** Independent [five-wallet valuation checks](reviews/m5-watch-overview.md) verified partial coverage, freshness, deduplication and reported USDC position value.

**Active work** [React Operations](reviews/react-operations.md), [saved trader rank comparison](reviews/m5-selection-workspace.md), [public wallet lookup and bookmark selection](reviews/m3-wallet-lookup-ui.md#owner-installation) and the [64-row Shadow poll](tasks/m2-shadow.md#qualification-of-the-64-row-public-activity-page) are installed. The next increment lets a returning viewer continue beyond the first 15 open Predictions positions for a watched wallet. Two distinct 15-row pages were observed using the official public SDK. The browser implementation is undergoing isolated qualification.

**M3 access** The [account decision](tasks/m3-account.md#existing-account-authorization) records real public Deposit Wallet observations and independent review of private access options. The optional key-based observer is outside owner onboarding. Private order access and revocation remain unverified. Complete historical corrections, sustained monitoring and funded M4 remain open.

**Resume** The Helsinki owner application and worker both run `329d34db31ea916c139299f61ad3e2f579698781`, image `sha256:e817b85d74c919d84ea8b6872268b5deea6d2172b6cc42cb6a1d1cfef9ae2c9e`. The [installed wallet journey](reviews/m3-wallet-lookup-ui.md#owner-installation) verified the existing public account and original workspace after upgrade. Use the private owner tunnel on 18765 and run `python3 tools/ops.py status --json` from the installed checkout. Qualify page continuation, expiry, partial results and wallet switching in the separate `polysia-position-pages-qa` workspace before integration. The retained [owner backup and cutover record](reviews/m5-same-schema-cutover.md#owner-installation) documents recovery.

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
