# PolySia — current project state

**Plan:** 2.0 — Greenfield Final
**Updated:** 2026-12-04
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

**Execution ownership.** The current Section 8 candidate and its test results are in [PR 40](https://github.com/PolySia-Systems/PolySia/pull/40). The coordinator owns integration and the release decision. Separate Astra reviewers qualify the financial behavior and the database cutover. The shared-account candidate runs in isolated Helsinki environments. Independent reviewers accepted the UTC report and public read sharing on the integrated candidate. Capacity-bound reductions and precise polling cadence are under test. The qualified schema migration still requires the final immutable build and actual owner cutover.

The original Hygiene Sol assignment stopped at quota and transferred to a successor. Independent review rejected two false-ready cases, then accepted corrected head `6c1beec`. The runtime packet merged at `21e99e0`. Remaining hygiene findings retain their named owners in the [hygiene ledger](tasks/project-hygiene.md). [Runtime PR](https://github.com/PolySia-Systems/PolySia/pull/38)

**Evidence by delivery stage.**

| Runbook and acceptance | Practical observation | Open gate |
| --- | --- | --- |
| B–E, A02/A03/A16 | The [native comparison and single strategy](tasks/section-8-native-execution.md) cover one-sided executable depth, a later sale and deferred settlement. The two-strategy native replay allocated 4 and 0.50 shares from one 4.50-share bid. Five forward and ten replay tests passed on `4a7dae99`. | Independent financial and recovery review of the integrated build. |
| D/G, A01/A07/A10/A11/Q01 | The [installed Builder](tasks/section-8-builder.md) passed nine browser cases on `1ff9039`, including real selection, save/reload, distinct duplication, preview and policy-correct activation. | Integrated shared-account browser and rendered review. Owner usability feedback remains pending. |
| F/I, A05/A13/A14/A15/A17 | Two independent public sessions on `cdc016d` completed five polls each, observed 0 and 5 rows, declared one gap each and created zero intents. They ended paused and unsubscribed, with zero holdings, receivables and reservations. A separate two-wallet shared run on `4a7dae99` completed four wallet reads over two cycles lasting 2.195 s and 2.752 s. It observed zero trades and ended with 10.00 simulated USD, both members paused and no pending work. | No naturally observed forward entry and exit in either window. Controlled SDK-to-ledger cases provide separate evidence. Wider sustained timing and source coverage retain their limits. |
| F17, A13/A15 | A reviewer reproduced a 20-of-22 loss on an SDK-decoded off-grid quote. On `dfcb5a5`, six cold-burst PostgreSQL/native tests passed, including retention of all 22 rows and the next market's fill. On `7c5fa81` a separate activity outage still processed terminal evidence and returned due capital exactly once while leaving activity coverage incomplete. | Independent recheck passed for both failure modes and a two-valid-market control. [PR 37](https://github.com/PolySia-Systems/PolySia/pull/37) integrated at `6b94bc3`. |
| H, A12/A17 | On `7c5fa81`, a private restore of the actual previous owner archive migrated from schema 1 to 2 with identical contents across ten business tables. The old executable rejected schema 2 with data intact. A new archive containing newly saved v3 strategies and a supervised shared account restored with both member entries paused, supervision off, previous generation fenced and financial state preserved. | Rehearse and independently qualify the precise release and operator cutover before installing schema 2. |
| E/F/G, A03/A10/A14/A16 | Independent Helsinki review rejected `3105525`. On `8e24bda`, four malformed SDK response cases across both account types held spendable funds at zero. The challenged-credit follow-up produced only the original fill. The installed UTC report showed the dispute, zero spendable cash and the retained 8.00 USD historical return. A wall-clock test recorded the three-share sale while the unrelated wallet was still waiting, with 1.00 share and 3.475300 USD remaining. After 35 polls, the shared report retained the earlier timeout after its original receipt had rotated out. | [Independent baseline failures and verification scope](reviews/section-8-financial.md). Integrated shared reporting and final release review remain due. |
| G22, A05/A10/A16 | `e74b2fb` provides a UTC account statement with per-strategy activity from shared forward or replay records. Its required CI passed. An unknown legacy financial decision and a disputed outcome held by only one member received additional regression coverage at `5c2628c`. | Independent Edge review accepted both fixes on `3f5191b` at 390 and 1366 px. The 0.00000001 USD payout rendered and downloaded exactly. Removing a member prevented the first download and preserved the last valid report on refresh. Ordinary replay returned 4.25 USD split 4.00/0.25. Owner usability feedback remains pending. |
| H24/J30, A12/A17 | Executor rehearsed interruption, preserved the original database volume and restored a subsequent policy-3 write from a newer backup. Independent testing confirmed precommit cancellation restored the original healthy services. | [Independent operator rehearsal](reviews/schema-upgrade.md#independent-rehearsal-on-4252ff5) passed cancellation, stale worker rejection, postcommit forward recovery and two fresh restores on `4252ff5`. Qualify the integrated artifact and actual owner installation. |

**Operating envelope and current corrections.** Two independent eight-round scheduler windows on the two-vCPU Helsinki host each committed five four-row receipts per run. At the `4252ff5` baseline the SDK transport saw 11 activity calls including one controlled timeout. At `6515705` it saw five shared calls. Variable admission timing skipped the fault slot in the second window. The runs recorded five and six early cadence deferrals respectively. Sampled application memory peaked at 146.3 and 150.4 MiB, database memory at 82.9 and 41.5 MiB. Maximum sampled database sessions were four and two, with zero observed lock waiters. All four accounts ended unsubscribed with zero reserved. No sustained throughput or provider quota claim follows from these windows. The worker correction is under independent controlled recheck.

On `3f5191b`, a fixed 2.02 USD policy made 33 buys and 31 sells through the native matcher. Its next eligible sale was refused by the 64-intent cap with 5.00 shares still held. The original 65 observations, 64 matched intents, 195 journal entries, 993.185500 USD cash and zero reservation remained inspectable. A 178,811-byte backup took 10.778 seconds and restored in 9.375 seconds to a separate fenced database. The full CLI export was 165,279 bytes. Single and shared capacity corrections remain under test before the owner cutover. [Public reads and reporting review](reviews/section-8-financial.md#integrated-public-reads-and-period-reports)

**Public-input policy (C7–9).** On Helsinki the pinned SDK paged two independently selected weekly-volume leaders twice (15 rows per page). Samples contained 49 trades, one merge and ten redemptions, with eight groups of trades tied at second precision. The continued cursors still had further history. Two position pages supplied current holdings without a verified earlier inventory. A separate public SELL sample returned ten trades. Two were cross-checked against the appropriate wallet activity, with matching wallet, transaction, condition, asset, shares and price (11.5 at 0.006 and 92.5 at 0.003). Both were already 41 seconds old on receipt and therefore ineligible for the existing 30-second gate. Two requested binary book batches returned no books. An empty response supplies no executable depth. None of these probes activated a run.

The pinned [activity model](https://github.com/Polymarket/py-sdk/blob/b93b8ab4ffcd0de28228f40fe1430309ab74e987/src/polymarket/models/data/activity.py) provides a trade and wallet identity, without a prior holding, order identifier, lot identifier or execution index. The candidate policy for D is one fixed-cost entry per outcome followed by a request to exit the remaining copied shares on a strictly later, independently eligible sale in that outcome. Fills depend on actual fresh bid depth, constraints and remaining follower inventory. Split or repeated trades must never multiply the entry cap or permit overselling. Same-second ambiguity, unresolved identity, incomplete required evidence and missing executable sides have explicit no-entry/no-execution cases. Exit-on-sale is a separately declared template, with independent review and a real product lifecycle still due. Existing saved policies retain their original meaning.

**M3 access** The [account decision](tasks/m3-account.md#existing-account-authorization) records real public Deposit Wallet observations and independent review of private access options. The optional key-based observer is outside owner onboarding. Private order access and revocation remain unverified. Complete historical corrections, sustained monitoring and funded M4 remain open.

**Installed owner revision.** The Helsinki health response on port 18765 reported `f018c28e1fb04c4d89899d9c7f8cc236c6c38edc`, schema 1 and Shadow mode with Live disabled. Both web and worker used image `sha256:9413ae7b17dd95bbd9a70fc3109a80417bca539d63af1cc2151bf9526e0c9ddb`. The actual owner archive was restored privately before this release was installed. Old/new/old qualification, physical volume identity, a complete business-data comparison and read-only browser checks at 390 and 1366 px passed. Protected main has integrated the further changes in PRs 37 and 38. Use the private owner tunnel at 18765 and keep the previous qualified image and recovery directions. [Directory review](https://github.com/PolySia-Systems/PolySia/pull/39) · [Recovery](recovery.md)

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
