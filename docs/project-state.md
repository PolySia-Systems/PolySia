# PolySia — current project state

**Plan:** 2.0 — Greenfield Final
**Updated:** 2026-12-05
**Installed product:** Shadow release on Helsinki with public three-family discovery, saved drafts, watch-only accounts, single-strategy simulated copying, two-strategy shared replay, UTC holdings/settlement reports and operator backup/recovery. The wider M3/M5 scope and funded M4 remain open.
**Current stage:** Section 8 Shadow delivery installed. The owner's stop point is the verified Runbook 1 and hygiene handoff. Runbook 2 and later product gates have no active assignment.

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
| Database | PostgreSQL 18.7, canonical schema 3, created directly in a fresh database. |
| Skills/plugins installed | Local Addy workflows, UI/UX Pro Max, Impeccable and Playwright discoverable; record representative use at the relevant milestone. |
| Test/review resource isolation | Private Compose projects, distinct database volumes and loopback ports. Local agents share laptop privileges. |
| CI / trusted integration enforcement | PR + required Repository check from GitHub Actions, administrator enforcement, zero required GitHub approvals; separate candidate review is procedural. |
| Funded trading authority | None established by this package |
| Paid data/background consumption | None established by this package |

Record nonsecret identity and access references only. Secret values, database contents and private account exports do not belong in this file.

## 2. Current task

**Section 8 handoff.** The independently reviewed Predictions Shadow lifecycle is installed on Helsinki. The [Runbook 1 handoff](tasks/section-8.md#runbook-1-handoff) records verified behavior and open product gates. The implementation and cleanup were integrated through [PR 40](https://github.com/PolySia-Systems/PolySia/pull/40). Required CI passed on the candidate and the protected merge.

**Product recovery.** On clean schema-3 candidate `88be378`, the Helsinki operator backed up a synthetic two-run workspace and restored it to a fresh database. The 22,209-byte archive retained 10.00 shares, 44.344000 USD cash, 9.999000 USD reserved and 4.00 USD receivable. The restore fenced supervision, preserved the pending intent and rejected a wrong digest. The source matched its pre-restore snapshot. Both disposable databases and the archive were removed after verification.

The original Hygiene Sol assignment stopped at quota and transferred to a successor. Independent review rejected two false-ready cases, then accepted corrected head `6c1beec`. The runtime packet merged at `21e99e0`. The [hygiene ledger](tasks/project-hygiene.md) records the disposition of F01–F23. [Runtime PR](https://github.com/PolySia-Systems/PolySia/pull/38)

**Evidence by delivery stage.**

| Runbook and acceptance | Practical observation | Open gate |
| --- | --- | --- |
| B–E, A02/A03/A16 | The [native comparison and single strategy](tasks/section-8-native-execution.md) cover one-sided executable depth, a later sale and deferred settlement. The two-strategy native replay allocated 4 and 0.50 shares from one 4.50-share bid. Five forward and ten replay tests passed on `4a7dae99`. | Independent capacity and product recovery trials passed within the scopes recorded below. |
| D/G, A01/A07/A10/A11/Q01 | The [installed Builder](tasks/section-8-builder.md) passed nine browser cases on `1ff9039`, including real selection, save/reload, distinct duplication, preview and policy-correct activation. | Independent UTC reporting review passed on the candidate as recorded below. Owner usability feedback remains pending. |
| F/I, A05/A13/A14/A15/A17 | Two independent public sessions on `cdc016d` completed five polls each, observed 0 and 5 rows, declared one gap each and created zero intents. They ended paused and unsubscribed, with zero holdings, receivables and reservations. A separate two-wallet shared run on `4a7dae99` completed four wallet reads over two cycles lasting 2.195 s and 2.752 s. It observed zero trades and ended with 10.00 simulated USD, both members paused and no pending work. | No naturally observed forward entry and exit in either window. Controlled SDK-to-ledger cases provide separate evidence. Wider sustained timing and source coverage retain their limits. |
| F17, A13/A15 | A reviewer reproduced a 20-of-22 loss on an SDK-decoded off-grid quote. On `dfcb5a5`, six cold-burst PostgreSQL/native tests passed, including retention of all 22 rows and the next market's fill. On `7c5fa81` a separate activity outage still processed terminal evidence and returned due capital exactly once while leaving activity coverage incomplete. | Independent recheck passed for both failure modes and a two-valid-market control. [PR 37](https://github.com/PolySia-Systems/PolySia/pull/37) integrated at `6b94bc3`. |
| E/F/G, A03/A10/A14/A16 | Independent Helsinki review rejected `3105525`. On `8e24bda`, four malformed SDK response cases across both account types held spendable funds at zero. The challenged-credit follow-up produced only the original fill. The installed UTC report showed the dispute, zero spendable cash and the retained 8.00 USD historical return. A wall-clock test recorded the three-share sale while the unrelated wallet was still waiting, with 1.00 share and 3.475300 USD remaining. After 35 polls, the shared report retained the earlier timeout after its original receipt had rotated out. | [Independent baseline failures and verification scope](reviews/section-8-financial.md). The installed release includes the independently accepted shared UTC report. |
| G22, A05/A10/A16 | `e74b2fb` provides a UTC account statement with per-strategy activity from shared forward or replay records. Its required CI passed. An unknown legacy financial decision and a disputed outcome held by only one member received additional regression coverage at `5c2628c`. | Independent Edge review accepted both fixes on `3f5191b` at 390 and 1366 px. The 0.00000001 USD payout rendered and downloaded exactly. Removing a member prevented the first download and preserved the last valid report on refresh. Ordinary replay returned 4.25 USD split 4.00/0.25. Owner usability feedback remains pending. |
| H24/J30, A12/A17 | The owner has authorized clean reconstruction of disposable Helsinki state. Product recovery remains an operator workflow exercised on current-schema fixtures, with restored work paused and previous executor authority fenced. | On schema 3, the host operator restore recovered reservations and open positions from a synthetic fixture. Edge requested the compatible application update and independently verified the fixture row and both services at the target. |

**Operating envelope.** Independent cadence review on `c44f899` admitted all 16 due polls in each of two eight-round two-account windows, recorded the timeout and resumed at the ten-second interval. The previously reproduced changed-time and canonical-alias failures were independently corrected on `2e0ae5a`. The scope includes single and shared reduction, settlement and closing cash. [Financial review](reviews/section-8-financial.md#capacity-and-identity-on-2e0ae5a) · [Measured workload](tasks/section-8-native-execution.md#measured-worker-and-recovery-envelope)

**Public-input policy (C7–9).** On Helsinki the pinned SDK paged two independently selected weekly-volume leaders twice (15 rows per page). Samples contained 49 trades, one merge and ten redemptions, with eight groups of trades tied at second precision. The continued cursors still had further history. Two position pages supplied current holdings without a verified earlier inventory. A separate public SELL sample returned ten trades. Two were cross-checked against the appropriate wallet activity, with matching wallet, transaction, condition, asset, shares and price (11.5 at 0.006 and 92.5 at 0.003). Both were already 41 seconds old on receipt and therefore ineligible for the existing 30-second gate. Two requested binary book batches returned no books. An empty response supplies no executable depth. None of these probes activated a run.

The pinned [activity model](https://github.com/Polymarket/py-sdk/blob/b93b8ab4ffcd0de28228f40fe1430309ab74e987/src/polymarket/models/data/activity.py) provides a trade and wallet identity, without a prior holding, order identifier, lot identifier or execution index. The installed policy uses one fixed-cost entry per outcome followed by a request to exit the remaining copied shares on a strictly later, independently eligible sale in that outcome. Fills depend on actual fresh bid depth, constraints and remaining follower inventory. Split or repeated trades must never multiply the entry cap or permit overselling. Same-second ambiguity, unresolved identity, incomplete required evidence and missing executable sides have explicit no-entry/no-execution cases. The installed exit-on-sale template passed independent controlled native lifecycle tests. The sampled public windows did not supply an eligible entry and subsequent exit.

**M3 access** The [account decision](tasks/m3-account.md#existing-account-authorization) records real public Deposit Wallet observations and independent review of private access options. The former optional key-based observer was removed. Private order access and revocation remain unverified. Funded M4 requires the owner's scoped authorization and engine qualification.

**Later product gates.** If the owner resumes the Master Plan, the financial executor and independent reviewer own historical correction reconciliation against an attributable amended source record. The runtime executor owns a sustained two-wallet public observation with coverage, elapsed time and closing obligations recorded. Current evidence covers the controlled correction and bounded windows above. Public discovery covers Predictions, Perps and Combos. Deeper Perps or Combos simulation and execution require a demonstrated product need and provider support, followed by family-specific accounting and recovery qualification under Master Plan E6. The coordinator owns that decision.

**Installed owner revision.** Protected merge `36dd9c4d87dd0ddaa6cda1495621b43fbc9bde2a` has the same source tree as reviewed PR head `c77cc80`. The exact merge image passed a fresh-database PostgreSQL/native test before installation. The app and worker on Helsinki both use `sha256:57646bd737e67d740354e4ac6d36ef8e6aaaf5d2b32b3e202baea298574d9796`. The owner endpoint reported schema 3, Shadow and Live disabled. The new database contained zero watched wallets, drafts, runs, shared accounts and intents. The update watcher and timer were active. Edge reached Operations, Saved workspace, Shadow runs and Shared Shadow accounts over the laptop SSH tunnel on port 18765. At both 390 and 1366 px, the four views fit the viewport without horizontal scrolling and produced zero page errors. Protected-merge CI passed 128 Python and 47 Chromium tests. [Operations](http://127.0.0.1:18765/operations) · [Required CI](https://github.com/PolySia-Systems/PolySia/actions/runs/47301584264)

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
