import type { Flows } from "@/generated/api/types.gen"
import { exact } from "./amounts"

export const flowFields = ["buy_gross_usd", "sale_gross_usd", "fees_usd", "returned_usd"] as const
// Only add amounts already posted by the producer. No pricing, allocation or fee policy here.
export function postedFlows(balance?: Flows) {
  const sums = {
    fees_usd: balance ? exact(balance.fees_usd) : 0n,
    buy_gross_usd: balance ? exact(balance.buy_gross_usd) : 0n,
    sale_gross_usd: balance ? exact(balance.sale_gross_usd) : 0n,
    returned_usd: balance ? exact(balance.returned_usd) : 0n,
  }
  return {
    sums,
    match(side: "BUY" | "SELL", { fee, gross }: { fee: bigint; gross: bigint }) {
      sums.fees_usd += fee
      sums[side === "BUY" ? "buy_gross_usd" : "sale_gross_usd"] += gross
    },
    returned(amount: bigint) {
      sums.returned_usd += amount
    },
    cash(initial: bigint) {
      return initial - sums.buy_gross_usd + sums.sale_gross_usd - sums.fees_usd + sums.returned_usd
    },
  }
}
export function consistentFlows(open: Flows, close: Flows, activity: Flows) {
  return flowFields.every((key) => exact(close[key]) - exact(open[key]) === exact(activity[key]))
}
export function consistentCash(balance: Flows, cash: string, allocation: string) {
  return postedFlows(balance).cash(exact(allocation)) === exact(cash)
}
export function consistentSpendable(
  cash: string,
  reserved: string,
  spendable: string,
  disputed: boolean
) {
  const free = exact(cash) - exact(reserved)
  return free >= 0n && exact(spendable) === (disputed ? 0n : free)
}
export type Interval = { from: string; through: string }
export function utcBounds({ from, through }: Interval) {
  return {
    start: Date.parse(from + "T00:00:00Z"),
    end: Date.parse(through + "T00:00:00Z") + 86400000,
  }
}
