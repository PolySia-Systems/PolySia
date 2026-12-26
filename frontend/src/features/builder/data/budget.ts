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
export function decisionState(assessment: Assessment, address: string, owner?: Selection) {
  if (!owner || owner.family !== "predictions" || owner.address !== address) return
  const id = assessment.results.find((r) => r.address === address)?.observation_id
  if (!id) return
  if (owner.budget_review?.observation_id === id) return "latest"
  if (owner.first_budget_review?.observation_id === id) return "first"
}
