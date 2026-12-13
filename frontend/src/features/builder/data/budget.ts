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
type History = Pick<Selection, "address" | "first_budget_review" | "budget_review"> & {
  evidence: Pick<Selection["evidence"], "observation_id">
}
export function decisionState(assessment: Assessment, address: string, records: History[]) {
  const row = assessment.results.find((r) => r.address === address)
  const id = row?.observation_id
  if (!id) return
  if (records.some((r) => r.evidence.observation_id === id)) return "conflict"
  const owner = records.find(
    (r) => r.budget_review?.observation_id === id || r.first_budget_review?.observation_id === id
  )
  if (!owner) return
  const latest = owner.budget_review?.observation_id === id
  const value = latest ? owner.budget_review : owner.first_budget_review
  if (
    owner.address !== address ||
    !value ||
    !row.sample ||
    !samePlan(assessment, value) ||
    row.status !== value.status ||
    row.reason !== value.reason ||
    row.sample.source !== value.source ||
    !sameTime(row.sample.observed_at, value.observed_at) ||
    (row.sample.market ?? null) !== value.market ||
    (row.sample.book?.minimum_cost ?? null) !== value.minimum_cost
  )
    return "conflict"
  return latest ? "latest" : "first"
}
