import { researchShortlist as callResearchShortlist } from "@/generated/api/sdk.gen"
import { samePlan, reviewRules, type Plan } from "@/domain/strategy"
import { verifiedCapacity } from "@/domain/run"
import { identical } from "@/platform/transport/values"
import type { Target } from "@/domain/target"
import { validSuggestion, validDecision } from "@/domain/decision"
import { sampleFacts } from "@/domain/observation"
import { policy, ReadError } from "@/platform/transport/client"
export type Assessment = import("@/generated/api/types.gen").ResearchShortlistResponse

function consistent(result: Assessment["results"][number], entry: string, policy: Plan["policy"]) {
  const { address, sample, entry_quote: q, observation_id: id, status, projection } = result
  if (
    id !== (projection?.observation_id ?? null) ||
    (projection &&
      (!sample ||
        projection.address !== address ||
        projection.policy !== policy ||
        projection.entry_usd !== entry ||
        !projection.source.trim() ||
        !projection.sample.source.trim() ||
        !sample.source.trim() ||
        projection.observed_at !== sample.observed_at ||
        projection.status !== status ||
        !projection.reason.trim() ||
        !projection.primary_reason.trim() ||
        projection.reason_code !== result.reason_code ||
        !identical(sampleFacts(projection.sample), sampleFacts(sample)) ||
        !identical(projection.entry_quote, q)))
  )
    return false
  return validDecision(result, entry, policy)
}
export async function assess({
  addresses,
  plan,
  source,
  later,
  signal,
}: {
  signal?: AbortSignal
  addresses: string[]
  plan: Plan
  source?: Target["publication"]
  later?: Target["later"]
}) {
  const [first, ...others] = addresses
  const result = (
    await callResearchShortlist({
      ...policy(signal),
      body: {
        addresses: [first, ...others],
        ...plan,
        ...(source && { source }),
        ...(later && { later }),
      },
      headers: { "X-PolySia-Entry-Illustrations": "1" },
    })
  ).data
  const capacity = result.entry_capacity
  const rows = result.results
  const receipts = rows.map((r) => r.observation_id).filter(Boolean)
  if (
    !samePlan(result, plan) ||
    !capacity ||
    capacity.basis !== "initial_budget" ||
    capacity.cash_allowances < 1 ||
    !verifiedCapacity(
      capacity,
      plan.budget_usd,
      plan.entry_usd,
      reviewRules[plan.policy].sale_limits?.entry_intents ?? reviewRules[plan.policy].max_intents
    ) ||
    !result.universe.trim() ||
    new Set(receipts).size !== receipts.length ||
    new Set(addresses).size !== addresses.length ||
    rows.length !== addresses.length ||
    result.considered !== rows.length ||
    result.eligible !== rows.filter((r) => r.status === "observed_fit").length ||
    result.excluded !== rows.filter((r) => r.status === "no_match").length ||
    result.unknown !== rows.filter((r) => r.status === "insufficient_evidence").length ||
    rows.some(
      (row, i) =>
        row.address !== addresses[i] ||
        !row.reason.trim() ||
        !row.primary_reason.trim() ||
        (row.projection && !identical(row.projection.suggestion?.source, source)) ||
        (row.projection && !identical(row.projection.suggestion?.later, later)) ||
        (row.projection?.suggestion && !validSuggestion(row.projection)) ||
        (row.projection && row.projection.budget_usd !== plan.budget_usd) ||
        !consistent(row, plan.entry_usd, plan.policy)
    )
  )
    throw new ReadError(
      "The assessment does not match these wallets, allowances or observations. Check again."
    )
  return result
}
