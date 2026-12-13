import * as budget from "@/generated/selectionBudget.cjs"
import { read, ReadError } from "@/platform/transport/read"
import type { Assessment } from "./requests"
import { samePlan } from "@/domain/strategy"
import { sameTime } from "@/domain/instant"
export type BudgetInput = budget.Request["body"] & { assessment: Assessment }
export async function attachBudget({ address, revision, observation_id }: BudgetInput) {
  const value = await read(budget, { body: { address, revision, observation_id } })
  if (
    value.family !== "predictions" ||
    value.address !== address ||
    value.revision < revision ||
    !Number.isSafeInteger(value.revision)
  )
    throw new ReadError("Unverified budget receipt.")
  return value
}
type Selection = import("@/generated/workspace.cjs").Result["selections"][number]
export function checkDecision(input: BudgetInput, item: Selection) {
  const { assessment, address, observation_id } = input
  const row = assessment.results.find(
    (r) => r.address === address && r.observation_id === observation_id
  )
  const value = item.budget_review
  if (!value || value.observation_id !== observation_id) return false
  if (
    !row?.sample ||
    !samePlan(assessment, value) ||
    row.status !== value.status ||
    row.reason !== value.reason ||
    row.sample.source !== value.source ||
    !sameTime(row.sample.observed_at, value.observed_at) ||
    (row.sample.market ?? null) !== value.market ||
    (row.sample.book?.minimum_cost ?? null) !== value.minimum_cost
  )
    throw new ReadError("The saved decision conflicts with this assessment.")
  return true
}
