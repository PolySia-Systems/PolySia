import type { SavedBookmark, WalletOverview } from "../../../generated/api/types.gen.ts"

// One index per validated overview. A directory can change while the provider reads finish.
export function coverage(report: WalletOverview) {
  const values = new Map(report.wallets.map((row) => [row.id, row]))
  return { report, values }
}
export function inScope(directory: SavedBookmark[], reading: ReturnType<typeof coverage>) {
  return (
    directory.length === reading.values.size &&
    directory.every((w) => {
      const row = reading.values.get(w.id)
      return row?.address === w.address && row.revision === w.revision && row.label === w.label
    })
  )
}
