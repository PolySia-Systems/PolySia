export type Pick = {
  address: string
  source: string
  observed_at: string
  period: string
  category: string | null
  sort: string
  stale: boolean
  provider_at?: string | null
}
export type Target = { origin: "Comparison" | "Saved research" | "Wallet standing"; picks: Pick[] }
