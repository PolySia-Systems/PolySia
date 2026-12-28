import type {
  Selection,
  StandingEvidence,
  MarketRulesV1Schema,
  Publication,
  Later,
} from "../generated/api/types.gen.ts"

type Source = Pick<
  StandingEvidence,
  "source" | "observed_at" | "period" | "category" | "sort" | "stale" | "provider_at"
>
export type NamedMarket = Pick<
  MarketRulesV1Schema,
  "slug" | "condition_id" | "asset_id" | "outcome" | "observed_at"
> & {
  question: string
  anchor: string
}
export type Target = {
  search?: {
    result: import("../generated/api/types.gen.ts").ResearchShortlistResponse
    wallet: string
  }
  publication?: Publication
  later?: Later
  researchPicks?: boolean
  boardTime?: string
  market?: NamedMarket
  origin:
    | "Rankings"
    | "Budget search"
    | "Comparison"
    | "Public position"
    | "Saved research"
    | "Wallet standing"
    | "Buyer research"
  picks: (ReturnType<typeof researchPick> & { name?: string | null })[]
}

export function researchPick(
  address: string,
  { source, observed_at, period, category, sort, stale, provider_at }: Source
) {
  return {
    address,
    source,
    observed_at,
    period,
    category: category ?? null,
    sort,
    stale,
    provider_at,
  }
}
export function savedTarget({ address, evidence }: Selection): Target {
  return { origin: "Saved research", picks: [researchPick(address, evidence)] }
}

export type Directory = {
  pages: string[]
  filter: string
  watch?: { id: string; address: string; revision: number }
}
export type Browse = { directory?: Directory; remember: (view: Directory) => void }
export type BuyerReturn = { target: Target; dismiss: () => void }
