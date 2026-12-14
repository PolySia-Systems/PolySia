import {
  exploreSearch as callExploreSearch,
  exploreDetail as callExploreDetail,
  marketRules as callMarketRules,
} from "@/generated/api/sdk.gen"
import { policy, ReadError } from "@/platform/transport/client"
import { instant } from "@/domain/instant"
import { publicPredictions } from "@/domain/ranking"
type List = { source: string; observed_at: string; next_cursor: string | null }
function checkPage(data: List, source: string, cursor?: string) {
  if (
    data.source !== source ||
    instant(data.observed_at) === undefined ||
    (data.next_cursor !== null &&
      (data.next_cursor === cursor || !/^[ -~]{1,4096}$/.test(data.next_cursor)))
  )
    throw new ReadError("Unverified source, time or continuation.")
}
export async function searchProfiles(
  query: import("@/generated/api/types.gen").ExploreSearchData["query"],
  signal: AbortSignal
) {
  const data = (await callExploreSearch({ ...policy(signal), query })).data
  checkPage(data, "Polymarket Gamma public profile search", query.cursor)
  if (data.profiles.some((r) => !r.name.trim()))
    throw new ReadError("These profiles could not be verified.")
  return data
}
export type Identity = import("@/generated/api/types.gen").MarketRulesData["query"]
export type PanelQuery = import("@/generated/api/types.gen").ExploreDetailData["query"]
export const options = { "X-PolySia-Position-Identity": "1" } as const
export async function loadPanel(query: PanelQuery, signal: AbortSignal) {
  const data = (await callExploreDetail({ ...policy(signal), query, headers: options })).data
  const { panel, family } = query
  const perps = family === "perps"
  checkPage(data, perps ? "Polymarket Perps public info v1" : publicPredictions, query.cursor)
  if (
    data.family !== family ||
    data.address !== query.address ||
    data.panel !== panel ||
    !data.coverage.trim() ||
    (panel === "statistics" && (family !== "predictions" || data.next_cursor)) ||
    (panel === "history" && data.next_cursor !== null) ||
    (perps && (panel === "history" || panel === "closed") && data.rows.length) ||
    data.rows.some((r) => {
      const market = r.market_identity
      if (
        !r.label.trim() ||
        (r.at !== null && instant(r.at) === undefined) ||
        (r.value !== null && !r.unit) ||
        (r.action !== null && !r.action.trim())
      )
        return true
      if (family === "predictions" && panel === "positions") {
        if (
          !r.asset_id ||
          market === undefined ||
          (market && (market.asset_id !== r.asset_id || !r.market))
        )
          return true
      } else if (market || r.asset_id) return true
      if (panel === "activity")
        return !r.event_kind || (r.value !== null && r.unit !== (perps ? "USD" : "USDC"))
      if (panel === "statistics") return !["markets", "trades", "USDC"].includes(r.unit ?? "")
      if (panel === "history") return !r.at || r.unit !== "USDC"
      return (
        r.unit !==
        (perps ? "USD" : family === "combos" || panel === "positions" ? "shares" : "USDC")
      )
    })
  )
    throw new ReadError("The panel identity, time or units do not match this wallet.")
  return data
}
export async function loadRules(query: Identity, outcome: string, signal: AbortSignal) {
  const data = (await callMarketRules({ ...policy(signal), query })).data
  if (
    data.asset_id !== query.asset_id ||
    data.slug !== query.slug ||
    data.condition_id !== query.condition_id ||
    data.outcome !== outcome ||
    data.source !== "Polymarket Gamma market" ||
    data.source_url !== "https://gamma-api.polymarket.com/markets/slug/" + query.slug ||
    instant(data.observed_at) === undefined ||
    (data.scheduled_end !== null && instant(data.scheduled_end) === undefined)
  )
    throw new ReadError("The rules do not match this position. Refresh the wallet positions.")
  return data
}
