import {
  hasVolume,
  metrics,
  type Board,
  type Period,
  type Market,
  type Metric,
} from "@/features/discovery/model/markets"
export type Scope = Pick<Board, "family" | "period" | "sort"> & { category: string | null }
export type Page = Scope & { cursor?: string }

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

export function search(page: Page) {
  const query = new URLSearchParams({ family: page.family, period: page.period, sort: page.sort })
  if (page.category) query.set("category", page.category)
  if (page.cursor) query.set("cursor", page.cursor)
  return query.toString()
}
