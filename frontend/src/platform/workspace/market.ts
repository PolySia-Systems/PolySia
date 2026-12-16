import { marketRules as callMarketRules } from "@/generated/api/sdk.gen"
import { policy, ReadError } from "@/platform/transport/client"
import { instant } from "@/domain/instant"
export type Identity = import("@/generated/api/types.gen").MarketRulesData["query"]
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
