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
type Frame = NonNullable<Saved["evidence"]["discovery"]>
export function validSample(basis: Frame["basis"]) {
  const [all, week] = basis.boards
  return (
    basis.boards.length === 2 &&
    all.period === "all" &&
    week.period === "week" &&
    basis.boards.every(
      (b) => b.size >= 1 && b.size <= 100 && instant(b.observed_at) !== undefined
    ) &&
    basis.overlap >= 0 &&
    basis.overlap <= Math.min(all.size, week.size) &&
    basis.rejected >= 0 &&
    basis.participants + basis.rejected <= 500 &&
    basis.participants >= basis.buyers &&
    basis.buyers >= basis.additional &&
    basis.buyers - basis.additional <= all.size + week.size - basis.overlap &&
    basis.additional >= 0 &&
    instant(basis.observed_at) !== undefined
  )
}
export const buyerPageSize = 12

export function validBuyer(buyer: Frame["buyer"], basis: Frame["basis"]) {
  const at = instant(buyer.at)
  const received = instant(basis.observed_at)
  if (at === undefined || received === undefined) return false
  const day = 86_400_000_000_000n
  const other = buyer.unattributed_buy_at === undefined ? at : instant(buyer.unattributed_buy_at)
  if (other === undefined || received - other > 21n * day || received - at > 21n * day) return false
  const latest = other > at ? other : at
  const age = received - latest
  const facts = buyer.activity
  if (facts) {
    const last = instant(facts.latest)
    if (
      last === undefined ||
      last < latest ||
      last > received ||
      facts.days < 1 ||
      facts.days > 22 ||
      facts.markets < 1 ||
      facts.markets > 500 ||
      facts.purchases < 1 ||
      facts.purchases > 500 ||
      facts.purchased_markets < 1 ||
      facts.purchased_markets > Math.min(facts.markets, facts.purchases) ||
      facts.ambiguous < 0 ||
      [facts.bought_usdc, facts.turnover_usdc].some((v) =>
        facts.ambiguous > 0 ? v !== null : !v || !/^\d{1,23}(?:\.\d{1,36})?$/.test(v)
      )
    )
      return false
  }
  return (
    buyer.address === buyer.address.toLowerCase() &&
    !!buyer.event.trim() &&
    buyer.events >= 1 &&
    buyer.events <= 500 &&
    age >= 0n &&
    age <= 21n * day &&
    buyer.priority === (age <= 7n * day ? "recent" : "light")
  )
}
export function validOriginal({ family, address, name, saved_at, evidence: e }: Saved) {
  const observed = instant(e.observed_at)
  const standing = instant(e.standing_observed_at)
  const category = e.category
  if (e.discovery) {
    const { buyer, basis } = e.discovery
    if (
      family !== "predictions" ||
      category !== "overall" ||
      e.period !== "all" ||
      buyer.address !== address ||
      !validSample(basis) ||
      !validBuyer(buyer, basis) ||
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
