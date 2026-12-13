import type { ResearchBoard } from "./generated/contracts.cjs"
import { metricKeys } from "./generated/metrics"
export { metricKeys }
export type Scope = Pick<Board, "family" | "period" | "sort"> & { category: string | null }
export type Page = Scope & { cursor?: string }

export type Board = ResearchBoard
export type Trader = Board["rows"][number]
export type Market = Board["family"]
export type Period = Board["period"]
export type Metric = Board["sort"]
export const markets = {
  predictions: "Predictions",
  combos: "Combos",
  perps: "Perps",
} satisfies Record<Market, string>
export const periods = {
  day: "Day",
  week: "Week",
  month: "Month",
  all: "All time",
} satisfies Record<Period, string>
export const topics = { overall: "All categories", sports: "Sports", esports: "Esports" }
export const metrics = { pnl: "PnL", volume: "Volume" } satisfies Record<Metric, string>
export const metricNames = { ...metrics, pnl: "Profit and loss" }
export const metricOptions = (family: Market) =>
  metricKeys.filter((key) => key !== "volume" || family !== "combos")

export const hasVolume = (family: Market) => metricOptions(family).includes("volume")

export function marketScope(
  family: Market,
  period: Period,
  sort: Metric,
  topic = "overall"
): Scope {
  return {
    family,
    period,
    category:
      family === "perps"
        ? null
        : family === "combos"
          ? "combos"
          : Object.hasOwn(topics, topic)
            ? topic
            : "overall",
    sort: hasVolume(family) ? sort : "pnl",
  }
}
export const defaultScope = (period: Period) => marketScope("predictions", period, "pnl")

export function rankingLabel({ family, period, sort, category }: Board) {
  const topic =
    family === "predictions" && category ? topics[category as keyof typeof topics] : null
  return [markets[family], topic, periods[period], "Rank by " + metrics[sort]]
    .filter(Boolean)
    .join(" · ")
}

export function shortAddress(address: string) {
  return address.slice(0, 6) + "…" + address.slice(-4)
}

export function nameOf(row: Pick<Trader, "address" | "name">) {
  return !row.name.trim() || row.name === row.address ? shortAddress(row.address) : row.name
}
