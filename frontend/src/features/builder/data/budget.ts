import { selectionBudget as callSelectionBudget } from "@/generated/api/sdk.gen"
import { policy, ReadError } from "@/platform/transport/client"
import type { Assessment } from "./requests"
export type BudgetInput = import("@/generated/api/types.gen").SelectionBudgetData["body"] & {
  assessment: Assessment
}
export async function attachBudget({ address, revision, observation_id }: BudgetInput) {
  const value = (
    await callSelectionBudget({ ...policy(), body: { address, revision, observation_id } })
  ).data
  if (
    value.family !== "predictions" ||
    value.address !== address ||
    value.revision < revision ||
    !Number.isSafeInteger(value.revision)
  )
    throw new ReadError("Unverified budget receipt.")
  return value
}
type Selection = import("@/generated/api/types.gen").WorkspaceResponse["selections"][number]
type History = Pick<Selection, "address" | "first_budget_review" | "budget_review">
export function decisionState(assessment: Assessment, address: string, records: History[]) {
  const id = assessment.results.find((r) => r.address === address)?.observation_id
  if (!id) return
  const owner = records.find(
    (r) =>
      r.address === address &&
      (r.budget_review?.observation_id === id || r.first_budget_review?.observation_id === id)
  )
  if (owner) return owner.budget_review?.observation_id === id ? "latest" : "first"
}
