import type { BudgetEvidence } from "../src/generated/api/types.gen.ts"

export const sample = "http://127.0.0.1:18791"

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
