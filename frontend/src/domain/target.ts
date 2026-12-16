import type { Selection, StandingEvidence } from "../generated/api/types.gen.ts"

type Source = Pick<
  StandingEvidence,
  "source" | "observed_at" | "period" | "category" | "sort" | "stale" | "provider_at"
>
export type Target = {
  origin: "Comparison" | "Saved research" | "Wallet standing"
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
