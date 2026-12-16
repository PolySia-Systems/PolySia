import rules from "@/generated/entry.json"
import type { EntryCapacityV1Schema, Match, RunResponse } from "@/generated/api/types.gen"
import { exact } from "./strategy"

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
  const cash = exact(state.cash)
  const held = exact(state.reserved)
  const disputes = Object.keys(state.disputes ?? {}).length > 0
  const hold = disputes
    ? "disputes"
    : state.pending
      ? "pending"
      : state.gap
        ? "gap"
        : state.paused
          ? "paused"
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
    held <= cash &&
    exact(run.spendable_usd) === (disputes ? 0n : cash - held) &&
    capacity.basis === "run_spendable" &&
    capacity.remaining_approvals <= limit &&
    verifiedCapacity(capacity, run.spendable_usd, config.entry, limit - used, hold)
  )
}

export function matchLabel(result: Match) {
  if (result.status === "FILLED") return "Filled"
  return result.fills.length ? "Partially filled · remainder canceled" : "Canceled without a fill"
}

export function reservationLabel(side: "BUY" | "SELL") {
  return side === "BUY" ? "Cash reserved" : "Sale approved"
}
