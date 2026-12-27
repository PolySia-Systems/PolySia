import {
  allocationReview,
  allocationResult,
  confirmAllocation,
  resolveAllocation,
} from "@/generated/api/sdk.gen"
import type { AllocationRequest, AllocationReview } from "@/generated/api/types.gen"
import { policy, ReadError } from "@/platform/transport/client"
import { identical } from "@/platform/transport/values"
import { exact, unit } from "@/domain/amounts"

export type { AllocationRequest, AllocationReview }
export async function activate(receipt: AllocationReview, request: string) {
  const { controlled, plan, reference } = receipt
  if (!controlled) throw new ReadError("No current controlled offer.")
  const { data } = await confirmAllocation({
    ...policy(),
    body: { plan, reference, mandate: controlled.mandate, request },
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
  return checked(body, data)
}

export async function resolveDecision(subject: AllocationRequest["subject"], request: string) {
  const { data } = await resolveAllocation({ ...policy(), body: { subject, request } })
  const receipt = data.accepted
  if (
    !identical(subject, data.subject) ||
    request !== data.request ||
    (data.status === "accepted" ? !receipt : receipt !== null) ||
    (receipt &&
      (receipt.request !== request ||
        !receipt.review.controlled ||
        receipt.review.plan.subject.revision > subject.revision ||
        !identical({ ...receipt.review.plan.subject, revision: subject.revision }, subject)))
  ) {
    throw new ReadError("Check the original account before continuing.")
  }
  if (receipt) checked(receipt.review.plan, receipt.review)
  return data
}

export async function decision(subject: AllocationRequest["subject"], signal: AbortSignal) {
  const { data } = await allocationResult({ ...policy(signal), body: subject })
  const review = data.accepted?.review
  if (
    !identical(subject, data.subject) ||
    !!review !== (data.control !== "unverified") ||
    (review &&
      (!review.controlled ||
        review.plan.subject.revision > subject.revision ||
        !identical({ ...review.plan.subject, revision: subject.revision }, subject)))
  ) {
    throw new ReadError("Check the original mandate and account.")
  }
  if (review) checked(review.plan, review)
  const scope = JSON.stringify([subject.lifetime, subject.wallet, subject.session])
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(scope))
  const key =
    "polysia.mandate." +
    Array.from(new Uint8Array(digest), (n) => n.toString(16).padStart(2, "0")).join("")
  return { data, key }
}

function checked(body: AllocationRequest, data: AllocationReview) {
  const cent = unit / 100n
  const cap = exact(body.maximum)
  let used = 0n
  const invalid = () =>
    new ReadError("Allocation evidence changed. Review the current limits again.")
  if (
    data.decision !== "disabled" ||
    (body.automatic && !body.members.length) ||
    (data.controlled && data.controlled.automatic !== body.automatic) ||
    (body.reductions && !body.automatic) ||
    (data.controlled && data.controlled.reductions !== body.reductions) ||
    (data.replaces && (!data.controlled || data.controlled.mandate === data.replaces.mandate)) ||
    (data.controlled && !body.members.length && !data.controlled.manual) ||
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
