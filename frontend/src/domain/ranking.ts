import type { Result as Board } from "@/generated/exploreBoard.cjs"
import { metricKeys } from "@/generated/metrics"
type Family = Board["family"]
export const hasVolume = (family: Family) => family !== "combos"
export const publicPredictions = "Polymarket Predictions Data API v2"
export const sampleSource = "Polymarket Predictions Data API v2 and CLOB order book"
export function standingSource(family: Family) {
  return family === "perps" ? "Polymarket Perps leaderboard v1" : publicPredictions
}
export function supportedCategory(family: Family, category: string | null | undefined) {
  if (category === undefined) return true
  return family === "predictions"
    ? ["overall", "sports", "esports"].includes(category ?? "")
    : family === "combos"
      ? category === "combos"
      : category === null
}
export function matchingDefinitions(a: Board["definitions"], b: Board["definitions"]) {
  return metricKeys.every(
    (key) =>
      a[key].id === b[key].id && a[key].unit === b[key].unit && a[key].meaning === b[key].meaning
  )
}
export function validDefinitions(
  family: Family,
  category: string | null | undefined,
  period: Board["period"],
  definitions: Board["definitions"]
) {
  const id = family + (category ? "." + category : "")
  return (
    metricKeys.every((key) => {
      const def = definitions[key]
      return (
        def.id === id + "." + key + "." + period + ".v1" && def.unit.trim() && def.meaning.trim()
      )
    }) &&
    definitions.pnl.unit === (family === "perps" ? "USD" : "USDC") &&
    definitions.volume.unit ===
      (family === "perps" ? "USD notional" : !hasVolume(family) ? "unavailable" : "shares")
  )
}
export function validStanding(
  family: Family,
  { rank, volume }: Pick<Board["rows"][number], "rank" | "volume">
) {
  return (
    (rank === null || (Number.isSafeInteger(rank) && rank > 0)) &&
    (volume === null || (hasVolume(family) && !volume.startsWith("-")))
  )
}
export function matchingScope(scope: unknown, family: Family, category: string | null | undefined) {
  return (
    !!scope &&
    typeof scope === "object" &&
    "category" in scope &&
    "family" in scope &&
    "metric" in scope &&
    scope.family === family &&
    scope.category ===
      (category ??
        (family === "predictions" ? "overall" : family === "combos" ? "combos" : null)) &&
    scope.metric === "pnl_rank"
  )
}
