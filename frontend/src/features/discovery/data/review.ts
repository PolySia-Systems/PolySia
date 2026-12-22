import { researchReview } from "@/generated/api/sdk.gen"
import { sameTime } from "@/domain/instant"
import { canScale } from "@/domain/amounts"
import { policy, ReadError } from "@/platform/transport/client"
import { identical } from "@/platform/transport/values"
import { savedSearch } from "./board"
import type { Board } from "../model/markets"

type Sample = NonNullable<Board["discovery"]>
export async function reviewBuyers(
  sample: Sample,
  addresses: string[],
  signal: AbortSignal,
  cycle?: number
) {
  const source = sample.publication
  // Resolve the other check from retained history. Never replace the open sample.
  const next =
    cycle && (await savedSearch(source.reference, signal, undefined, cycle)).board?.discovery
  if (cycle && (!next || next.publication.reference !== source.reference))
    throw new ReadError("The later check is unavailable. Reopen the schedule.")
  const later = next && cycle ? { cycle, revision: next.revision } : null
  const { data } = await researchReview({
    ...policy(signal),
    body: { source, addresses, ...(later && { later }) },
  })
  const wallets = addresses.length ? addresses : data.picks
  const checks = new Map(data.checks.map((c) => [c.address, c]))
  const pairs = wallets.flatMap((a, i) => wallets.slice(i + 1).map((b) => [a, b]))
  const amounts = (values: (string | null)[]) =>
    values.every((v) => v === null || /^-?\d{1,100}$/.test(v))
  if (
    !identical(source, data.source) ||
    !sameTime(data.observed_at, sample.basis.observed_at) ||
    !identical(later, data.later) ||
    (next
      ? !sameTime(data.later_at, next.basis.observed_at) || !data.frozen
      : !!data.later_at || !!checks.size) ||
    new Set(wallets).size !== wallets.length ||
    checks.size !== data.checks.length ||
    !identical(
      wallets,
      data.profiles.map((p) => p.address)
    ) ||
    !identical(
      pairs,
      data.overlap.map((p) => [p.left, p.right])
    ) ||
    data.profiles.some((p) => {
      const c = checks.get(p.address)
      return (
        (later && (!c || !identical(c.prior, p.direction))) ||
        [p.direction, c?.later, c?.updated_prior].some(
          (t) => t && [t.gross, t.without_best, t.worst].some((v) => v !== null && !canScale(v))
        ) ||
        !amounts([
          p.net_trading_micro,
          p.leader_before_rebates_micro,
          p.copy_net_micro,
          p.copy_after_best_micro,
          p.matched_lower_micro,
          p.matched_without_best_micro,
          ...p.copy_contexts.map((x) => x.net),
        ]) ||
        (c &&
          !amounts([c.later_net_micro, c.later_after_best_micro, c.later_matched_after_best_micro]))
      )
    })
  )
    throw new ReadError("The wallets or dates do not match this sample. Reopen the check.")
  return data
}
