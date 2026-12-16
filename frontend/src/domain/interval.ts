import type { Flows } from "@/generated/api/types.gen"
import { exact } from "./strategy"

export const flowFields = ["buy_gross_usd", "sale_gross_usd", "fees_usd", "returned_usd"] as const
export function consistentFlows(open: Flows, close: Flows, activity: Flows) {
  return flowFields.every((key) => exact(close[key]) - exact(open[key]) === exact(activity[key]))
}
export function consistentCash(balance: Flows, cash: string, allocation: string) {
  return (
    exact(cash) + exact(balance.buy_gross_usd) + exact(balance.fees_usd) ===
    exact(allocation) + exact(balance.sale_gross_usd) + exact(balance.returned_usd)
  )
}
export type Interval = { from: string; through: string }
export function utcBounds({ from, through }: Interval) {
  return {
    start: Date.parse(from + "T00:00:00Z"),
    end: Date.parse(through + "T00:00:00Z") + 86400000,
  }
}
