import type { Result as Board } from "@/generated/exploreBoard.cjs"
import { metricKeys } from "@/generated/metrics"
import { instant } from "./instant"
type Saved = import("@/generated/workspace.cjs").Result["selections"][number]
type Family = Board["family"]
export const hasVolume = (family: Family) => family !== "combos"
export const publicPredictions = "Polymarket Predictions Data API v2"
export const sampleSource = "Polymarket Predictions Data API v2 and CLOB order book"
function rankingSource(family: Family) {
  return family === "perps" ? "Polymarket Perps leaderboard v1" : publicPredictions
}
export function validOrigin(
  family: Family,
  row: { source: string; observed_at: string; provider_at?: string | null }
) {
  const observed = instant(row.observed_at)
  const provider = instant(row.provider_at)
  return (
    row.source === rankingSource(family) &&
    observed !== undefined &&
    (row.provider_at == null || (provider !== undefined && provider <= observed))
  )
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
export function matchingScope(
  scope: Saved["evidence"]["standing_scope"],
  family: Family,
  category: string | null | undefined
) {
  return (
    !!scope &&
    scope.family === family &&
    supportedCategory(family, scope.category) &&
    (category === undefined || scope.category === category) &&
    scope.metric === "pnl_rank"
  )
}
export function validOriginal({ family, address, name, saved_at, evidence: e }: Saved) {
  const observed = instant(e.observed_at)
  const standing = instant(e.standing_observed_at),
    stats = instant(e.stats_observed_at)
  const category = e.category === undefined ? e.standing_scope?.category : e.category
  if (
    observed === undefined ||
    instant(saved_at) === undefined ||
    (e.standing_observed_at != null && standing === undefined) ||
    (e.stats_observed_at != null && stats === undefined)
  )
    return false
  // Combined profile observations can include independently timed statistics.
  if (
    standing !== undefined &&
    standing !== observed &&
    (e.sort !== undefined || stats !== observed || observed > standing)
  )
    return false
  return (
    address === e.address &&
    name === e.name &&
    (!e.family || family === e.family) &&
    validOrigin(family, e) &&
    supportedCategory(family, category) &&
    (e.standing_available !== false || (e.rank === null && e.pnl === null && e.volume === null)) &&
    (!e.standing_stale || e.stale) &&
    (!e.observation_id || !e.stale) &&
    validStanding(family, e) &&
    (!e.sort || e.sort === "pnl") &&
    (!e.definitions || validDefinitions(family, category, e.period, e.definitions)) &&
    (!e.standing_scope || matchingScope(e.standing_scope, family, category))
  )
}
