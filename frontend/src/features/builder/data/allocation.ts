import { allocationReview, confirmAllocation } from "@/generated/api/sdk.gen"
import type { AllocationRequest, AllocationReview } from "@/generated/api/types.gen"
import { policy, ReadError } from "@/platform/transport/client"
import { identical } from "@/platform/transport/values"
import { exact, unit } from "@/domain/amounts"

export type { AllocationRequest, AllocationReview }
export async function activate(receipt: AllocationReview) {
  const { controlled, plan, reference } = receipt
  if (!controlled) throw new ReadError("No current controlled offer.")
  const { data } = await confirmAllocation({
    ...policy(),
    body: { plan, reference, mandate: controlled.mandate },
  })
  if (
    !identical(plan.subject, data.subject) ||
    data.reference !== reference ||
    data.mandate !== controlled.mandate ||
    data.run !== controlled.run
  )
    throw new ReadError("Check the original account before continuing.")
  return data
}

export async function allocation(body: AllocationRequest, signal: AbortSignal) {
  const { data } = await allocationReview({ ...policy(signal), body })
  const cent = unit / 100n
  const cap = exact(body.maximum)
  let used = 0n
  const invalid = () =>
    new ReadError("Allocation evidence changed. Review the current limits again.")
  if (
    data.decision !== "disabled" ||
    !identical(body, data.plan) ||
    Object.keys(data.budgets).length !== body.members.length
  )
    throw invalid()
  for (const member of body.members) {
    const budget = exact(data.budgets[member.draft])
    if (budget === 0n || budget !== ((cap * exact(member.weight)) / (100n * unit * cent)) * cent)
      throw invalid()
    used += budget
  }
  if (used + exact(data.residue) !== cap) throw invalid()
  if (data.controlled) {
    const perOrder = exact(data.controlled.per_order)
    if (perOrder <= 0n || perOrder > cap || data.controlled.expires_ms <= 0) throw invalid()
  }
  return data
}
