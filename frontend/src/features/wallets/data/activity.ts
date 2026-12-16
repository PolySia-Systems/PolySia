import { accountActivity, accountCommand, accountProposal } from "@/generated/api/sdk.gen"
import type {
  AccountCommandData,
  Activity,
  Exercise,
  ProposedOrder,
  Subject,
} from "@/generated/api/types.gen"
import { policy, UnverifiedScope } from "@/platform/transport/client"
import { identical } from "@/platform/transport/values"
import { exact, unit } from "@/domain/strategy"
export type { Activity, Exercise, ProposedOrder, Subject }
export type Command = AccountCommandData["body"]

function verify(ok: unknown): asserts ok {
  if (!ok) throw new UnverifiedScope("The execution evidence changed. Check this account again.")
}
function checked(query: Subject, data: Activity) {
  const { wallet, session, revision, lifetime } = data
  verify(
    identical(query, { wallet, session, revision, lifetime }) && (!data.stopped || data.paused)
  )
  const ids = new Set<string>()
  const trades = new Set<string>()
  const owners = new Map<string, string>()
  let committed = 0n
  for (const order of data.orders) {
    verify(
      order.subject.wallet === wallet &&
        order.subject.lifetime === lifetime &&
        order.subject.session === session &&
        order.control <= data.control &&
        (order.status === "disputed") === !!order.conflict &&
        !ids.has(order.operation)
    )
    ids.add(order.operation)
    const sale = order.side === "SELL"
    verify(
      sale === !!order.opening && (!sale || (exact(order.amount) === 0n && !!order.exit_reason))
    )
    if (sale)
      verify(
        data.orders.some(
          (row) =>
            row.operation === order.opening &&
            row.side === "BUY" &&
            row.asset === order.asset &&
            row.draft === order.draft &&
            row.terms_id === order.terms_id
        )
      )
    if (order.cancelled_by) verify(order.status === "withheld" && !order.ioc_cancelled)
    const reserved = exact(order.reserve)
    let held = 0n,
      cost = 0n,
      matched = 0n,
      fees = 0n
    for (const fill of order.fills) {
      const key = fill.venue_order + "/" + fill.trade
      const value = exact(fill.cost)
      verify(
        (!owners.has(fill.venue_order) || owners.get(fill.venue_order) === order.operation) &&
          fill.venue_order === order.fills[0].venue_order &&
          !trades.has(key) &&
          exact(fill.quantity) > 0n &&
          exact(fill.price) > 0n &&
          fill.side === order.side &&
          (sale
            ? exact(fill.price) >= exact(order.limit)
            : exact(fill.price) <= exact(order.limit)) &&
          value * unit ===
            exact(fill.price) * exact(fill.quantity) + (sale ? -1n : 1n) * exact(fill.fee) * unit
      )
      owners.set(fill.venue_order, order.operation)
      trades.add(key)
      matched += exact(fill.quantity)
      fees += exact(fill.fee)
      if (!sale) cost += value
      if (!sale && fill.kind !== "void") held += value
    }
    const closed = order.status === "closed" || order.status === "withheld"
    verify(
      matched <= exact(order.quantity) &&
        fees <= exact(order.fee_ceiling) &&
        cost + reserved <= exact(order.amount) &&
        (closed
          ? reserved === 0n
          : order.status === "disputed" || reserved + cost === exact(order.amount)) &&
        (order.status !== "withheld" || matched === 0n)
    )
    committed += held + reserved
  }
  const cap = exact(data.maximum)
  verify(
    committed === exact(data.committed) &&
      exact(data.remaining) === (cap > committed ? cap - committed : 0n)
  )
  return data
}
export async function activity(body: Subject, signal: AbortSignal) {
  return checked(body, (await accountActivity({ ...policy(signal), body })).data)
}
export async function preview(body: Exercise) {
  const { data } = await accountProposal({ ...policy(), body })
  verify(
    identical(data.subject, body.subject) &&
      data.operation === body.operation &&
      data.draft === body.draft &&
      data.terms_id === body.terms_id &&
      data.revision === body.revision &&
      (data.opening ?? null) === (body.opening ?? null) &&
      (data.side === "SELL") === !!body.opening &&
      exact(data.amount) <= exact(data.available) &&
      exact(data.quantity) >= exact(data.minimum) &&
      (body.opening
        ? exact(data.amount) === 0n
        : exact(data.quantity) * exact(data.limit) <= exact(data.amount) * unit)
  )
  return data
}
export async function command(body: Command) {
  return checked(body.subject, (await accountCommand({ ...policy(), body })).data)
}
