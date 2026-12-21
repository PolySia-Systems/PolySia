import type { ExploreBoardResponse as Board } from "@/generated/api/types.gen"
import dimensions from "@/generated/metrics.json"
export const metricKeys = dimensions as Board["sort"][]
import { instant } from "./instant"
type Saved = import("@/generated/api/types.gen").WorkspaceResponse["selections"][number]
type Family = Board["family"]
export const hasVolume = (family: Family) => family !== "combos"
export const publicPredictions = "Polymarket Predictions Data API v2"
export function validOrigin(
  family: Family,
  row: Pick<Board, "source_id" | "source_version" | "observed_at" | "provider_at">
) {
  const observed = instant(row.observed_at)
  const provider = instant(row.provider_at)
  return (
    (family === "perps"
      ? row.source_id === "perps_leaderboard" && row.source_version === 1
      : row.source_id === "data_standing" && row.source_version === 2) &&
    observed !== undefined &&
    (row.provider_at == null || (provider !== undefined && provider <= observed))
  )
}
function supportedCategory(family: Family, category: string | null | undefined) {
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
      a[key].id === b[key].id &&
      a[key].unit === b[key].unit &&
      !!a[key].meaning.trim() &&
      !!b[key].meaning.trim()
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
  const standing = instant(e.standing_observed_at)
  const category = e.category
  if (e.discovery) {
    const { buyer, basis } = e.discovery
    const at = instant(buyer.at)
    const received = instant(basis.observed_at)
    if (
      family !== "predictions" ||
      category !== "overall" ||
      e.period !== "all" ||
      buyer.address !== address ||
      !buyer.event.trim() ||
      buyer.events < 1 ||
      at === undefined ||
      received === undefined ||
      at > received ||
      basis.boards.length !== 2 ||
      basis.boards[0].period !== "all" ||
      basis.boards[1].period !== "week" ||
      basis.additional < 1
    )
      return false
  }
  if (observed === undefined || instant(saved_at) === undefined || standing !== observed)
    return false
  return (
    address === e.address &&
    name === e.name &&
    family === e.family &&
    validOrigin(family, e) &&
    supportedCategory(family, category) &&
    (e.standing_available !== false || (e.rank === null && e.pnl === null && e.volume === null)) &&
    (!e.standing_stale || e.stale) &&
    (!e.observation_id || !e.stale) &&
    validStanding(family, e) &&
    e.sort === "pnl" &&
    validDefinitions(family, category, e.period, e.definitions) &&
    matchingScope(e.standing_scope, family, category)
  )
}
