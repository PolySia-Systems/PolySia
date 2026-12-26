import rules from "@/generated/entry.json"
import type {
  IndependentPeriodSchema,
  EntryCapacityV1Schema,
  Match,
  RunResponse,
  Summary,
} from "@/generated/api/types.gen"
import { validFee } from "./decision"
import { decimal, exact, unit } from "./amounts"
import { consistentSpendable } from "./interval"

export function entryStatus(paused: boolean, held: boolean, ready = "Not paused at last check") {
  return paused ? "Entries paused" : held ? "Entries held" : ready
}

export function memberSummary(run: Summary, key: string) {
  const interrupted = run.interrupted?.[key] !== undefined
  return (
    entryStatus(run.paused[key], run.restore_hold || interrupted) +
    (interrupted ? " · Read interrupted" : "")
  )
}

export function independentStatus(run: RunResponse) {
  return entryStatus(
    run.state.paused,
    !!run.entry_capacity.hold || !!run.resume_blocker || !run.entry_capacity.remaining_approvals,
    "Entries enabled"
  )
}

export function verifiedCapacity(
  capacity: EntryCapacityV1Schema,
  spendable: string,
  entry: string,
  remaining: number,
  hold: EntryCapacityV1Schema["hold"] = null
) {
  const size = exact(entry)
  const whole = capacity.cash_allowances
  return (
    capacity.spendable_usd === spendable &&
    capacity.entry_usd === entry &&
    size > 0n &&
    Number.isSafeInteger(whole) &&
    BigInt(whole) === exact(spendable) / size &&
    Number.isSafeInteger(remaining) &&
    remaining >= 0 &&
    capacity.remaining_approvals === remaining &&
    capacity.hold === hold &&
    capacity.full_allowance_entries === (hold ? 0 : Math.min(whole, remaining))
  )
}

export function verifiedRun(run: RunResponse, lifetimeIntents?: number) {
  const { config, state, entry_capacity: capacity } = run
  const disputes = Object.keys(state.disputes ?? {}).length > 0
  const hold = disputes
    ? "disputes"
    : state.pending
      ? "pending"
      : state.gap
        ? "gap"
        : state.paused
          ? "paused"
          : state.interrupted_ms !== undefined
            ? "interrupted"
            : null
  const sale = config.policy === "exit_on_later_sale"
  const limit = sale ? config.capacity.entry_intents : config.capacity.max_intents
  const used = run.entry_approvals
  if (!Number.isSafeInteger(used) || used < 0 || used > limit) return false
  // Only a lifetime export carries every hold strategy intent. Sales are not entry approvals.
  if (
    sale
      ? used !== state.admission?.entries
      : lifetimeIntents !== undefined && used !== lifetimeIntents
  )
    return false
  return (
    config.fee_model === rules.independent_fee_model &&
    config.settlement_model === rules.independent_settlement_model &&
    consistentSpendable(state.cash, state.reserved, run.spendable_usd, disputes) &&
    (state.pending !== null || exact(state.reserved) === 0n) &&
    exact(run.pending_settlement_usd) ===
      state.receivables.reduce((sum, item) => sum + exact(item.amount), 0n) &&
    capacity.basis === "run_spendable" &&
    capacity.remaining_approvals <= limit &&
    verifiedCapacity(capacity, run.spendable_usd, config.entry, limit - used, hold)
  )
}

type Request = { side: "BUY" | "SELL"; size: string; limit: string }
type Execution = { result: Match; fee_usd: string; gross_usd: string }

export function matchedAmounts(order: Request, row: Execution) {
  const ids = new Set<string>()
  let filled = 0n
  let value = 0n
  const limit = exact(order.limit)
  for (const fill of row.result.fills) {
    const price = exact(fill.price)
    const size = exact(fill.size)
    if (
      ids.has(fill.trade_id) ||
      !size ||
      !price ||
      (order.side === "BUY" ? price > limit : price < limit)
    )
      return
    ids.add(fill.trade_id)
    filled += size
    value += price * size
  }
  const requested = exact(order.size)
  const gross = exact(row.gross_usd)
  const fee = exact(row.fee_usd)
  if (
    filled > requested ||
    (filled === requested) !== (row.result.status === "FILLED") ||
    value !== gross * unit ||
    !validFee(gross, fee)
  )
    return
  return { filled, requested, limit, gross, fee }
}

export function matchLabel(result: Match, order: Request) {
  const size = result.fills.reduce((sum, fill) => sum + exact(fill.size), 0n)
  const action = order.side === "BUY" ? "bought" : "sold"
  if (result.status === "FILLED") return "Filled · " + decimal(size) + " " + action
  if (!size) return "Canceled without a fill · No cash moved"
  const requested = exact(order.size)
  return (
    decimal(size) +
    " of " +
    decimal(requested) +
    " " +
    action +
    " · " +
    decimal(requested - size) +
    " canceled"
  )
}

export function cashChange(side: Request["side"], row: Execution) {
  const gross = exact(row.gross_usd)
  const amount = (side === "BUY" ? -gross : gross) - exact(row.fee_usd)
  return signedChange(amount)
}

export function dailyEquity(points: IndependentPeriodSchema["period"]["equity"]["boundaries"]) {
  // A sparse point covers every midnight up to (but excluding) the next point.
  return points.map((point, index) => {
    const open = points[index - 1]
    const change =
      !open || open.equity_usd === null || point.equity_usd === null
        ? null
        : signedChange(
            exact(point.equity_usd) -
              exact(open.equity_usd) -
              exact(point.allocation_usd) +
              exact(open.allocation_usd)
          )
    return { ...point, change }
  })
}

function signedChange(amount: bigint) {
  return (amount < 0n ? "−" : amount > 0n ? "+" : "") + decimal(amount < 0n ? -amount : amount)
}

export function reservationLabel(side: "BUY" | "SELL") {
  return side === "BUY" ? "Cash reserved" : "Sale approved"
}
