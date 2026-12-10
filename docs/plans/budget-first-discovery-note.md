# Budget-First Discovery — Deferred Proposal

**Status: DEFERRED — inactive, retained for a future owner decision.** This is the former Budget-First Discovery proposal, separated from the UX refinement specification at the owner's direction. It is not part of any Foundation assignment or an automatically assigned Runbook 03 task. Do not load it as execution guidance, plan work against it, or implement it without a separate explicit owner decision. The original related Runbook 03 v1.1 E3/G1 acceptance references (A01, A06, A07; affected A02, A09–A11 and Q01) are historical context only; independently approved Runbook 03 requirements remain unchanged. The proposal below preserves the intended outcome and candidate acceptance checks for possible future adoption. It grants no account, signing, trading, paid-data, deployment or other authority.

## Problem

The existing budget check requires the user to select one to three Predictions traders first. It evaluates those wallets correctly within its stated evidence limits, but it does not help a beginner who knows their budget and does not know whom to copy. A user must already have made the decision the discovery feature is meant to help them make.

Historical evidence (recheck only if separately assigned): [UI at the original baseline](https://github.com/PolySia-Systems/PolySia/blob/1988e9ce47d514271d1456760e9bf3aa1827f841/frontend/src/research-decisions.tsx) and [server shortlist](https://github.com/PolySia-Systems/PolySia/blob/1988e9ce47d514271d1456760e9bf3aa1827f841/polysia/explore.py).

## Goal and required outcome

A user with no trader selected enters their total budget, per-entry allowance and supported holding/exit policy, then chooses **Find suitable traders**. PolySia finds candidates from a clearly stated, bounded public Predictions ranking scope and checks them against those exact inputs. The user can understand the results, choose a trader, save the evidence and open the existing Strategy Builder with the same values. Manual comparison remains useful but is not a prerequisite.

## Implement the smallest reliable solution

- Reuse the current public leaderboard, source observations, budget assessment, fee/sizing/price/freshness checks, saved-selection contracts and Builder. Obtain candidates from an existing ranking page or another explicitly bounded supported scope; let the user expand or change that scope deliberately. Prefer existing capacity and caching controls. Do not scan the entire provider or introduce a new recommendation engine, scoring model, database, paid feed or background monitoring service.
- Keep provider rank separate from suitability. Explain the scope, selection rule, evidence age, minimum size/cost and relevant constraints. Distinguish observed fit, no match and insufficient evidence. Show actual counts assessed, excluded, unknown and any unassessed candidates; never imply exhaustive coverage.
- Never relax the budget, policy or execution safeguards to produce a match. An old trade, a missing executable quote or historical profit is not evidence of present affordability. Observed fit is not a fill guarantee or profitability prediction. An optional same-budget exploratory draft must remain clearly labelled.
- Keep the interface short and consistent with the accepted design. Save only a deliberate choice; no automatic strategy activation, subscription, signing or order. Replace unnecessary duplicate UI/logic directly; no experimental-data migration.

## Acceptance, validation and independent verification

| Check | Required observable result |
| --- | --- |
| Beginner journey | With zero preselected traders, enter valid inputs and find candidates without knowing a wallet/name. The declared search scope, candidate identities and actual counts agree with the returned evidence. |
| Correct decisions | Representative controlled cases include a fitting candidate, an unaffordable candidate and missing/stale evidence. Mixed and no-match results remain truthful. Invalid inputs are rejected; the original budget and policy are unchanged. |
| Real public read | On the exact candidate, exercise a supported public ranking scope and inspect the returned assessments against the existing authoritative checks. An honest insufficient-evidence result passes this real-read check; prove the positive path separately with a controlled fixture. Do not wait for or manufacture a profitable match. |
| End-to-end handoff | Select a result, save its actual evidence, reopen the draft and verify exact wallet, total budget, entry allowance and exit policy. No run or financial effect occurs until a separately explicit supported action. |
| Practical quality | Inspect desktop and narrow layouts, clear empty/error/partial states, and a scoped provider failure. Work remains bounded; no duplicate retry path or disruption of independent financial operations. |

Reuse valid Runbook 02 evidence and existing tests. The executor adds the smallest affected regression that fails the current manual-selection-only behavior, then proves the new journey. A fresh independent reviewer performs the beginner task on the exact candidate and checks source, results and handoff. Record the revision, commands/journey, observed results and limitations in the existing acceptance record. No arbitrary score, match rate or test-count target.

**Proposed completion if separately authorized:** the budget-first path works without manual trader selection, retains truthful evidence and exact user constraints, and is independently accepted under E3/G1. Transfer the accepted outcome to the existing product and acceptance records, then retire this note from active planning. Do not create a new backlog or repeat unrelated qualification.
