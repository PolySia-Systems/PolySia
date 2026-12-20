import type {
  BudgetEvidence,
  ResearchBoard,
  Ranking,
  StandingEvidence,
} from "../src/generated/api/types.gen.ts"

// Sample reads remain on the controlled server even with an installed page URL.
export const sample = "http://127.0.0.1:18791"

export function standingFacts(
  board: ResearchBoard,
  row: Ranking,
  observation_id: string
): StandingEvidence {
  const { family, period, category, source, provider_at, observed_at, stale, definitions } = board
  return {
    ...row,
    family,
    period,
    category,
    source,
    provider_at,
    observed_at,
    stale,
    definitions,
    observation_id,
    sort: "pnl",
    source_id: "data_standing",
    source_version: 2,
    standing_available: true,
    standing_stale: stale,
    standing_observed_at: observed_at,
    standing_scope: { family, category, metric: "pnl_rank" },
  }
}

export const initialPlan = {
  budget_usd: "50.00",
  entry_usd: "5.00",
  policy: "hold_to_resolution",
} as const

export function unknownShortlist(
  plan: { budget_usd: string; entry_usd: string },
  count: number,
  universe = "Selected wallets"
) {
  return {
    ...plan,
    universe,
    considered: count,
    eligible: 0,
    excluded: 0,
    unknown: count,
    entry_capacity: {
      basis: "initial_budget",
      spendable_usd: plan.budget_usd,
      entry_usd: plan.entry_usd,
      cash_allowances: 10,
      remaining_approvals: 64,
      hold: null,
      full_allowance_entries: 10,
    },
  }
}

export function budgetFacts(
  address: string,
  observed_at: string,
  reason: string,
  market: string | null = null,
  more = false
) {
  const source = "Polymarket Predictions Data API v2 and CLOB order book"
  return {
    address,
    family: "predictions",
    currency: "USD",
    source_id: "predictions_activity_clob",
    source_version: 2,
    decision_ms: Date.parse(observed_at),
    rule_version: "shadow-fixed-entry.v1",
    age_limit_ms: 30000,
    primary_reason: reason,
    reason_code: "missing_book",
    entry_quote: null,
    sample: {
      source,
      observed_at,
      book: null,
      more,
      stale: false,
      sample_size: 0,
      ...(market && { market }),
    },
  } satisfies Partial<BudgetEvidence>
}

export function rejection(scope: string, error: string) {
  return {
    error,
    outcome: "refused",
    diagnostic: {
      scope,
      reason: "rejected",
      reference: "a".repeat(32),
      observed_at: "2026-12-01T10:00:00Z",
      next_action: "Review inputs.",
    },
  }
}
