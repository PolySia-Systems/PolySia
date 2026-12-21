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

// Minimal public all-time source rows, 2026-12-21. Observation clocks and
// identifiers belong to the isolated replay of the retained provider replies.
export const frozenPair = {
  revision: "7303cd845fa26decf1db9026209adec34a486d8e79fb72cc68a15b723a50fb2f",
  basis: {
    method: "overall-buyers.v1",
    observed_at: "2026-12-21T08:10:35.513721+00:00",
    participants: 257,
    buyers: 184,
    additional: 183,
    overlap: 3,
    more: true,
    rejected: 10,
    boards: [
      { period: "all", observed_at: "2026-12-21T08:10:35.443696+00:00", size: 100, more: true },
      { period: "week", observed_at: "2026-12-21T08:10:35.473679+00:00", size: 100, more: true },
    ],
  },
  buyer: {
    address: "0xb55fa1296e6ec55d0ce53d93b9237389f11764d4",
    name: "0xb55fa1296E6ec55D0cE53d93B9237389f11764d4-1777575277609",
    side: "BUY",
    event: "sol-updown-5m-1797838500",
    condition: "0x01191c6c4ad24a9a71e52c6f5cd1c39763000000000000000000000000000000",
    transaction: "0xf790f6fa177124c711922b79eb0f17f78f9f32e980ef55c82dd900722e6ea9f4",
    asset: "496680193654294640282292548024030698652695312195273647624634857811693535233",
    at: "2026-12-21T07:38:05+00:00",
    events: 1,
    priority: "recent",
  },
  records: [
    {
      user_id: "0x56687bf447db6ffa42ffe2204a05edaa20f55839",
      rank_pnl: 1,
      pnl: "22053933.752321",
      volume: "43013258.515682",
      user_name: "Theo4",
      observation_id: "c3815ac9e494197b63570b4621a4adc9c36e345d6d674d490f5fd9471fadd7ae",
      observed_at: "2026-12-21T08:10:35.666218+00:00",
    },
    {
      user_id: "0xb55fa1296e6ec55d0ce53d93b9237389f11764d4",
      rank_pnl: 3328124,
      pnl: "-17728.225424",
      volume: "181542346.30072474",
      user_name: "0xb55fa1296E6ec55D0cE53d93B9237389f11764d4-1777575277609",
      observation_id: "1fb615e1315e5734b090bbba532cee5208802b2b654bf5f183ebc31301c3d004",
      observed_at: "2026-12-21T08:10:35.575599+00:00",
    },
  ],
}
