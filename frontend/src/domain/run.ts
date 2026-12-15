import rules from "@/generated/entry.json"
import { exact } from "./strategy"

export function verifiedRun(run: import("@/generated/api/types.gen").RunResponse) {
  const { config, state, entry_capacity: capacity } = run
  const cash = exact(state.cash)
  const held = exact(state.reserved)
  return (
    config.fee_model === rules.independent_fee_model &&
    config.settlement_model === rules.independent_settlement_model &&
    held <= cash &&
    exact(run.spendable_usd) === (Object.keys(state.disputes ?? {}).length ? 0n : cash - held) &&
    capacity.spendable_usd === run.spendable_usd &&
    capacity.entry_usd === config.entry
  )
}
