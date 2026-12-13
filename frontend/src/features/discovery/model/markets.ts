import type { Result as ResearchBoard } from "@/generated/exploreBoard.cjs"
import { metricKeys } from "@/generated/metrics"
export { metricKeys }
export type Board = ResearchBoard
export type Trader = Board["rows"][number]
export type Market = Board["family"]
export type Period = Board["period"]
export type Metric = Board["sort"]
export const metrics = { pnl: "PnL", volume: "Volume" } satisfies Record<Metric, string>
export const presentation = { pnl: "change", volume: "amount" } as const satisfies Record<
  Metric,
  string
>
export const metricNames = { ...metrics, pnl: "Profit and loss" }
export const metricOptions = (family: Market) =>
  metricKeys.filter((key) => key !== "volume" || family !== "combos")

export const hasVolume = (family: Market) => metricOptions(family).includes("volume")
