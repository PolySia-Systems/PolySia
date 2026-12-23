import { nameOf, walletSet, type WalletIdentity } from "@/domain/wallet"
import type { ExploreBoardResponse as ResearchBoard, Publication } from "@/generated/api/types.gen"
import { hasVolume, metricKeys } from "@/domain/ranking"
export { hasVolume }
export { metricKeys }
export type Sample = import("@/generated/api/types.gen").DiscoverySample
export type ResearchTrial = import("@/generated/api/types.gen").ResearchTrial
export type Board = ResearchBoard & {
  discovery?: Omit<Sample, "ranked"> & {
    withheld: number
    issuedMs: number
    publication: Publication
  }
}
export type Trader = Board["rows"][number]
// Ranked leaders and event buyers share a table, but were observed separately.
export function buyerRevision(frame: Board["discovery"], address: string) {
  return frame?.buyers.some((r) => r.address === address) ? frame.revision : undefined
}

export function evidenceSource(board: Board, address: string) {
  const sample = board.discovery
  if (!sample) return board
  if (!buyerRevision(sample, address))
    return { ...board, source: board.source + " · All-time ranking" }
  return {
    ...board,
    source: board.source + " · Buyer sample",
    observed_at: sample.basis.observed_at,
    provider_at: null,
  }
}

export type Market = Board["family"]
export type Period = Board["period"]
export type Metric = Board["sort"]
export const metrics = { pnl: "PnL", volume: "Volume" } satisfies Record<Metric, string>
export const presentation = { pnl: "change", volume: "amount" } as const satisfies Record<
  Metric,
  string
>
export const metricNames = { ...metrics, pnl: "Profit and loss" }
export const metricOptions = (family: Market) =>
  metricKeys.filter((key) => key !== "volume" || hasVolume(family))

// A compact list, the inspector and a comparison lead with the same reading.
// The wide table retains stable column positions when the user changes sort.
export function rankedMetrics({ family, sort }: Pick<Board, "family" | "sort">) {
  return [sort, ...metricOptions(family).filter((metric) => metric !== sort)]
}

// Resolve names against the entire visible set before abbreviating addresses.
export function traderIdentities(rows: Trader[]) {
  const wallets = walletSet(rows.map((row) => row.address))
  const names = new Map<string, number>()
  for (const row of rows) {
    const name = nameOf(row)
    names.set(name, (names.get(name) ?? 0) + 1)
  }
  return {
    ...wallets,
    name(row: WalletIdentity) {
      const name = nameOf(row)
      return (names.get(name) ?? 0) > 1
        ? name + " · " + wallets.short(row.address)
        : wallets.name(row)
    },
  }
}
