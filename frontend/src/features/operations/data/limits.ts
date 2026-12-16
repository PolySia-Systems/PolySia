import { readLimits, previewLimits, applyLimits } from "@/generated/api/sdk.gen"
import type { ReadChange, ReadCaps } from "@/generated/api/types.gen"
import { constraints } from "@/domain/signals"
import { policy, ReadError } from "@/platform/transport/client"

export { constraints }
export type { ReadCaps, ReadChange }
const tab = crypto.randomUUID()
const headers = { "X-PolySia-Tab": tab }
export async function fingerprint() {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(tab))
  return Array.from(new Uint8Array(digest), (n) => n.toString(16).padStart(2, "0")).join("")
}
export async function inspect(signal: AbortSignal) {
  const { data } = await readLimits({ ...policy(signal), headers })
  for (const key of ["concurrency", "budget"] as const) {
    const max = data.maximum[key],
      limit = data.effective[key]
    if (
      !max ||
      !limit ||
      limit > max ||
      max > constraints[key].maximum ||
      limit > (data.requested[key] ?? max)
    )
      throw new ReadError("Inconsistent public capacity.")
  }
  if (
    data.unresolved > 0 !== (data.reason === "unresolved") ||
    (data.unresolved > 0 && !data.held) ||
    data.routes.some(
      (r) =>
        r.total_outcomes > r.total_starts ||
        r.attempts > r.total_starts ||
        r.successes + r.errors > r.total_outcomes
    )
  )
    throw new ReadError("Inconsistent public read evidence.")
  if (data.applied !== null && data.applied > data.revision)
    throw new ReadError("Invalid applied revision.")
  return data
}
export function same(a: ReadCaps, b: ReadCaps) {
  return a.budget === b.budget && a.concurrency === b.concurrency
}
export async function change({
  body,
  commit,
  readBack = false,
  before,
}: {
  body: ReadChange
  commit: boolean
  readBack?: boolean
  before: ReadCaps
}) {
  const send = commit ? applyLimits : previewLimits
  const { data } = await send({ ...policy(), headers, body })
  const result = data.request
  const after = { ...before, ...body.change }
  if (
    (!readBack && data.committed !== commit) ||
    result.reference !== body.reference ||
    result.lifetime !== body.lifetime ||
    result.revision !== body.revision ||
    result.change.budget !== body.change.budget ||
    result.change.concurrency !== body.change.concurrency ||
    !same(data.before, before) ||
    !same(data.after, after) ||
    data.resulting_revision !== body.revision + Number(!same(before, after))
  )
    throw new ReadError("Limit receipt could not be verified.")
  return data
}
