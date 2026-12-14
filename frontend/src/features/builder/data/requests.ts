import {
  researchShortlist as callResearchShortlist,
  preview as callPreview,
  draft as callDraft,
} from "@/generated/api/sdk.gen"
import { identical } from "@/platform/transport/values"
import { validDecision } from "@/domain/decision"
import { sampleFacts } from "@/domain/observation"
import { policy, ReadError } from "@/platform/transport/client"
import { exact, samePlan, type Draft, type Plan } from "@/domain/strategy"
export type Assessment = import("@/generated/api/types.gen").ResearchShortlistResponse
export type Saved = import("@/generated/api/types.gen").DraftResponse
export type Proposal = { input: Draft; preview: string }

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
export async function assess({ addresses, plan }: { addresses: string[]; plan: Plan }) {
  const [first, ...others] = addresses
  const result = (
    await callResearchShortlist({
      ...policy(),
      body: { addresses: [first, ...others], ...plan },
      headers: { "X-PolySia-Entry-Illustrations": "1" },
    })
  ).data
  const capacity = result.entry_capacity
  const rows = result.results
  const receipts = rows.map((r) => r.observation_id).filter(Boolean)
  if (
    !samePlan(result, plan) ||
    !capacity ||
    capacity.spendable_usd !== plan.budget_usd ||
    capacity.entry_usd !== plan.entry_usd ||
    !Number.isSafeInteger(capacity.cash_allowances) ||
    capacity.cash_allowances < 1 ||
    capacity.full_allowance_entries !==
      Math.min(capacity.cash_allowances, capacity.remaining_approvals) ||
    exact(plan.entry_usd) * BigInt(capacity.cash_allowances) > exact(plan.budget_usd) ||
    exact(plan.entry_usd) * (BigInt(capacity.cash_allowances) + 1n) <= exact(plan.budget_usd) ||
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
        (row.projection && row.projection.budget_usd !== plan.budget_usd) ||
        !consistent(row, plan.entry_usd, plan.policy)
    )
  )
    throw new ReadError(
      "The assessment does not match these wallets, allowances or observations. Check again."
    )
  return result
}
export async function describe(input: Draft): Promise<Proposal> {
  const result = (await callPreview({ ...policy(), body: input })).data
  if (!result.preview.trim()) throw new ReadError("The preview is empty. Request a new preview.")
  return { input, preview: result.preview }
}
export function confirmed({ input, preview }: Proposal, value: Saved) {
  const expected = { ...input, revision: input.revision + 1 }
  if (!Object.entries(expected).every(([key, field]) => value[key as keyof Saved] === field))
    return false
  // The server derives this text from the same inputs in this release. A
  // different writer can change the inputs, but cannot change only the preview.
  if (value.preview !== preview) throw new ReadError("Inconsistent draft preview.")
  return true
}
export async function save(proposal: Proposal) {
  const result = (
    await callDraft({ ...policy(), body: { ...proposal.input, preview: proposal.preview } })
  ).data
  if (!confirmed(proposal, result)) throw new ReadError("Draft receipt mismatch.")
  return result
}
