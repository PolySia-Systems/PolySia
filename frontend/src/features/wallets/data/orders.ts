import { orders, orderReview, orderApprove, orderControl } from "@/generated/api/sdk.gen"
import type {
  OrderBook,
  OrderReview,
  OrderRequest,
  OrderRecord,
  OrderControlData,
  Subject,
} from "@/generated/api/types.gen"
import { policy, ReadError } from "@/platform/transport/client"
import { identical } from "@/platform/transport/values"
import { validFillClock } from "@/domain/instant"
import { exact, scaled, unit } from "@/domain/amounts"

export type { OrderBook, OrderReview, OrderRequest, Subject }
export type OrderTerms = OrderReview | OrderRecord
export type Control = OrderControlData["body"]
const cent = unit / 100n
function verify(ok: unknown): asserts ok {
  if (!ok) throw new ReadError("Unverified order evidence. Check this account before continuing.")
}

export function orderHold(error: unknown) {
  return error instanceof ReadError ? error.orderHold : undefined
}

function terms(book: OrderBook, order: OrderTerms) {
  const retired = "run" in order && order.run !== book.run
  const sale = order.unit === "shares"
  if (order.handover) {
    const lot = order.handover
    verify(
      sale &&
        order.opening &&
        lot.asset === order.asset &&
        exact(order.signed) <= exact(lot.shares) &&
        (retired || identical(lot, book.lots?.[order.opening]))
    )
  }
  if ("run" in order) verify(retired === (order.mandate !== book.mandate))
  const size = exact(order.nominal),
    limit = exact(order.limit),
    bound = exact(order.signed)
  verify(
    size > 0n &&
      size % cent === 0n &&
      limit > 0n &&
      limit < unit &&
      bound > 0n &&
      (sale
        ? (order.origin === "copy" || retired || book.manual_sales) &&
          !!order.opening &&
          !!order.exit_reason &&
          size === bound &&
          exact(order.maximum) === 0n &&
          size <= exact(retired ? order.per_order : book.per_order)
        : !order.opening &&
          !order.exit_reason &&
          order.unit === "pUSD" &&
          bound === ((size * limit) / unit / cent) * cent &&
          exact(order.maximum) === bound + exact(order.fee) &&
          exact(order.maximum) <= exact(order.available) &&
          exact(order.maximum) <= exact(retired ? order.per_order : book.per_order)) &&
      (retired || book.assets.includes(order.asset)) &&
      order.quote_ms > 0 &&
      order.quote_ms < order.expires_ms
  )
  if (order.origin === "manual") verify(!order.member && !order.leader && order.source_ms === null)
  else
    verify(
      order.source_ms &&
        order.leader &&
        order.member &&
        (retired ||
          !book.ready ||
          book.members.some((m) => m.draft === order.member && m.leader === order.leader))
    )
}

export function checkedOrders(subject: Subject, data: OrderBook) {
  verify(
    identical(data.subject, subject) &&
      (data.execution === "isolated" || data.execution === "live") &&
      new Set(data.records.map((r) => r.intent)).size === data.records.length
  )
  if (data.future)
    verify(data.automatic && !data.manual && data.members.length && data.assets.length <= 16)
  const inScope = (asset: string) =>
    data.assets.includes(asset) || (data.future && /^\d+$/.test(asset))
  if (data.exit_coverage) {
    for (const [opening, shares] of Object.entries(data.exit_coverage.lots)) {
      verify(
        exact(shares) > 0n &&
          data.records.some(
            (r) => r.intent === opening && r.unit === "pUSD" && r.status === "closed"
          )
      )
    }
  }
  if (data.members.length) {
    const scan = data.monitoring
    if (scan)
      verify(
        data.automatic &&
          Object.keys(scan.held_members ?? {}).every((key) =>
            data.members.some((m) => m.draft === key)
          ) &&
          [...(scan.missing_assets ?? []), ...(scan.sale_unknown ?? [])].every(inScope) &&
          (scan.waiting ?? []).every(
            (item) =>
              data.members.some((m) => m.draft === item.member) &&
              inScope(item.asset) &&
              scan.since_ms < item.source_ms &&
              item.source_ms < data.expires_ms
          ) &&
          ["pending", "current", "interrupted", "gap"].includes(scan.status) &&
          scan.since_ms > 0 &&
          scan.since_ms < data.expires_ms &&
          (scan.through_ms === null
            ? scan.status !== "current"
            : scan.since_ms <= scan.through_ms && scan.through_ms < data.expires_ms) &&
          (scan.last_signal_ms === null ||
            (scan.since_ms < scan.last_signal_ms && scan.last_signal_ms < data.expires_ms))
      )
    verify(
      new Set(data.members.map((m) => m.draft)).size === data.members.length &&
        new Set(data.members.map((m) => m.leader)).size === data.members.length
    )
    let weight = 0n,
      allocated = 0n
    for (const item of data.members) {
      weight += exact(item.weight)
      allocated += exact(item.budget)
      verify(
        exact(item.budget) > 0n &&
          exact(item.budget) ===
            ((exact(data.maximum) * exact(item.weight)) / unit / 100n / cent) * cent
      )
    }
    verify(
      weight === 100n * unit && allocated + exact(data.allocation_residue) === exact(data.maximum)
    )
  }
  let used = 0n
  const trades = new Set<string>(),
    owners = new Map<string, string>()
  for (const order of data.records) {
    terms(data, order)
    const sale = order.unit === "shares"
    if (sale)
      verify(
        data.records.some(
          (r) =>
            r.intent === order.opening &&
            r.origin === order.origin &&
            r.unit === "pUSD" &&
            r.asset === order.asset &&
            r.member === order.member &&
            r.leader === order.leader &&
            (order.handover
              ? r.run === order.handover.run &&
                r.mandate === order.handover.mandate &&
                r.run !== order.run &&
                r.mandate !== order.mandate &&
                r.status === "closed"
              : r.run === order.run &&
                r.strategy_run === order.strategy_run &&
                r.mandate === order.mandate)
        )
      )
    if (order.timing) {
      const t = order.timing
      if (t.native) {
        const { checks_us, accepted_us, terminal_us } = t.native
        verify(
          t.admitted_to_ms !== null &&
            !!t.acknowledged_at &&
            validFillClock(t.native) &&
            Number.isSafeInteger(checks_us) &&
            checks_us >= 0 &&
            (accepted_us === null ||
              (Number.isSafeInteger(accepted_us) && accepted_us >= 0 && accepted_us <= terminal_us))
        )
      }
      verify(
        Number.isSafeInteger(t.reviewed_from_ms) &&
          Number.isSafeInteger(t.reviewed_to_ms) &&
          t.reviewed_from_ms <= t.reviewed_to_ms &&
          t.reviewed_to_ms < order.expires_ms &&
          ((t.admitted_from_ms === null && t.admitted_to_ms === null) ||
            (t.admitted_from_ms !== null &&
              t.admitted_to_ms !== null &&
              t.admitted_from_ms >= t.reviewed_from_ms &&
              t.admitted_to_ms >= t.admitted_from_ms &&
              t.admitted_to_ms < order.expires_ms)) &&
          exact(t.bid_or_ask) > 0n &&
          (order.origin === "copy"
            ? !!t.basis &&
              t.basis.reference === t.bid_or_ask &&
              t.basis.book_ms === order.quote_ms &&
              (t.basis.source_kind === "TICK" ||
                (scaled(t.basis.source_shares!) > 0n && scaled(t.basis.source_gross!) > 0n))
            : !t.basis) &&
          [
            t.reserved_at,
            t.acknowledged_at,
            t.first_fill_recorded_at,
            t.last_fill_recorded_at,
            t.last_settlement_recorded_at,
          ].every((value) => value === null || Number.isFinite(Date.parse(value)))
      )
    }
    if (order.disputed_report) verify(order.status === "disputed")
    let principal = 0n,
      fees = 0n
    const reserve = exact(order.reserve)
    for (const fill of order.fills) {
      const size = exact(fill.quantity),
        price = exact(fill.price),
        fee = exact(fill.fee),
        cost = exact(fill.cost)
      const key = fill.venue_order + "/" + fill.trade
      verify(
        size > 0n &&
          price > 0n &&
          (sale
            ? fill.side === "SELL" && price >= exact(order.limit)
            : fill.side === "BUY" && price <= exact(order.limit)) &&
          cost * unit === size * price + (sale ? -fee : fee) * unit &&
          !trades.has(key) &&
          (!owners.has(fill.venue_order) || owners.get(fill.venue_order) === order.intent) &&
          fill.venue_order === order.fills[0].venue_order
      )
      owners.set(fill.venue_order, order.intent)
      trades.add(key)
      principal += sale ? size : cost - fee
      fees += fee
      if (!sale && fill.kind !== "void") used += cost
    }
    // A FAK buy signs quote cents. A better execution can deliver more than the nominal shares.
    verify(
      principal <= exact(order.signed) &&
        fees <= exact(order.fee) &&
        (sale ? reserve === 0n : reserve + principal + fees <= exact(order.maximum))
    )
    if (["closed", "settling", "withheld"].includes(order.status)) verify(reserve === 0n)
    else if (!sale && order.status !== "disputed")
      verify(reserve + principal + fees === exact(order.maximum))
    if (["reserved", "withheld"].includes(order.status)) verify(!order.fills.length)
    if (order.status === "closed") verify(!order.fills.some((f) => f.kind === "fill"))
    used += reserve
  }
  verify(used === exact(data.committed))
  return data
}

export async function inspect(subject: Subject, signal: AbortSignal) {
  const book = checkedOrders(subject, (await orders({ ...policy(signal), body: subject })).data)
  const scope = JSON.stringify([subject.lifetime, subject.wallet, book.mandate])
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(scope))
  const key =
    "polysia.approval." +
    Array.from(new Uint8Array(digest), (n) => n.toString(16).padStart(2, "0")).join("")
  return { book, key }
}

export async function prepare(book: OrderBook, body: OrderRequest) {
  const result = (await orderReview({ ...policy(), body })).data
  verify(
    identical(body.subject, result.subject) &&
      body.mandate === result.mandate &&
      body.intent === result.intent
  )
  const choice = body.instruction
  if ("draft" in choice)
    verify(
      result.member === choice.draft &&
        book.members.some((m) => m.draft === choice.draft && m.terms === choice.terms && !m.held)
    )
  else
    verify(
      result.origin === "manual" &&
        result.action === choice.id &&
        choice.asset === result.asset &&
        exact(result.limit) === exact(choice.limit) &&
        exact(result.nominal) === exact(choice.nominal) &&
        ("opening" in choice
          ? result.opening === choice.opening &&
            result.unit === "shares" &&
            exact(result.fee) <= exact(choice.maximum_fee)
          : result.unit === "pUSD" && exact(result.maximum) <= exact(choice.maximum))
    )
  terms(book, result)
  return { body, result }
}

function settledOrders(book: OrderBook) {
  return Object.fromEntries(
    book.records
      .filter((r) => r.status === "closed" && r.fills.some((f) => f.kind === "settled"))
      .map((r) => [r.intent, r.fills])
  )
}

export function postingsChanged(before: OrderBook, after: OrderBook) {
  return (
    before.records !== after.records &&
    identical(before.subject, after.subject) &&
    !identical(settledOrders(before), settledOrders(after))
  )
}

export async function commit(input: Awaited<ReturnType<typeof prepare>> | Control) {
  const { data } =
    "result" in input
      ? await orderApprove({
          ...policy(),
          body: { ...input.body, review: input.result.review, clock: input.result.clock },
        })
      : await orderControl({ ...policy(), body: input })
  const request = "result" in input ? input.body : input
  verify(data.mandate === request.mandate)
  if ("action" in request && request.action === "retire")
    verify(
      data.refused_intent === request.intent
        ? !data.records.some((r) => r.intent === request.intent)
        : data.records.some((r) => r.intent === request.intent)
    )
  if ("result" in input)
    verify(
      data.records.some((r) => r.intent === input.body.intent && r.action === input.result.action)
    )
  return checkedOrders(request.subject, data)
}
