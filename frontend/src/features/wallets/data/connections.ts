import { accountSection, connections, changeConnection } from "@/generated/api/sdk.gen"
import type { AccountSectionData, Decision, Access } from "@/generated/api/types.gen"
import { policy, ReadError, UnverifiedScope } from "@/platform/transport/client"
import { scaled } from "@/domain/strategy"

export type { Access, Decision }
export type Query = AccountSectionData["body"]

export function scopeLost(error: unknown) {
  return (
    error instanceof UnverifiedScope ||
    (error instanceof ReadError && (error.status === 403 || error.status === 409))
  )
}
function verify(ok: unknown): asserts ok {
  if (!ok) throw new UnverifiedScope("Account evidence changed. Check access again.")
}
export async function offers(signal: AbortSignal) {
  const { data } = await connections(policy(signal))
  verify(new Set(data.accounts.map((a) => a.wallet)).size === data.accounts.length)
  for (const a of data.accounts) {
    verify(
      a.status !== "readable" ||
        (a.operation && a.revision > 0 && Date.parse(a.expires) > Date.now())
    )
  }
  return data
}
export async function decide(body: Decision) {
  const { data } = await changeConnection({ ...policy(), body })
  verify(
    data.operation === body.operation &&
      data.wallet === body.wallet &&
      data.session === body.session &&
      data.revision > body.revision
  )
  return data
}
export async function section(query: Query, signal: AbortSignal) {
  const { data } = await accountSection({ ...policy(signal), body: query })
  verify(
    data.wallet === query.wallet &&
      data.lifetime === query.lifetime &&
      data.revision === query.revision &&
      data.session === query.session &&
      data.section === query.section
  )
  const { source, balance, available, coverage } = data
  if (coverage === "complete")
    verify(
      Date.parse(data.observed) <= Date.now() && Date.now() - Date.parse(data.observed) < 30000
    )
  verify(new Set(data.holdings.map((h) => h.asset)).size === data.holdings.length)
  verify((data.section === "positions" && coverage === "complete") || data.holdings.length === 0)
  verify((data.section === "history" && coverage === "complete") === (data.history_count !== null))
  if (query.section === "funds" && coverage !== "missing") {
    verify(
      source &&
        source.wallet === query.wallet &&
        source.session === query.session &&
        source.observed === data.observed &&
        source.cash === balance
    )
    if (coverage === "complete") {
      verify(data.orders !== null && data.sell_commitments !== null)
      const sells = new Map<string, bigint>()
      let total = 0n
      const one = scaled("1")
      for (const order of data.orders) {
        const price = scaled(order.price),
          remaining = scaled(order.original) - scaled(order.matched)
        verify(price > 0n && price < one && remaining > 0n)
        if (order.side === "BUY") total += price * remaining
        else sells.set(order.asset, (sells.get(order.asset) ?? 0n) + remaining)
      }
      verify(Object.keys(data.sell_commitments).length === sells.size)
      for (const [asset, value] of Object.entries(data.sell_commitments))
        verify(sells.get(asset) === scaled(value))
      verify(total === scaled(source.reserved) * one)
      verify(
        available !== null && scaled(available) + scaled(source.reserved) === scaled(source.cash)
      )
    } else verify(available === null && data.orders === null && data.sell_commitments === null)
  } else
    verify(
      data.sell_commitments === null &&
        data.orders === null &&
        source === null &&
        balance === null &&
        available === null
    )
  return data
}
export function unsupported(error: unknown) {
  return (
    error instanceof ReadError &&
    error.definite &&
    error.status === 403 &&
    error.reason === "account_unsupported"
  )
}
