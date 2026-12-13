import { useCallback, useState } from "react"
import { metricKeys, type Board, type Trader } from "@/features/discovery/model/markets"

export const comparisonLimit = 3

type Picked = { row: Trader; receipt: string }

export function useComparison(board: Board | undefined, scope: string) {
  const [picks, setPicks] = useState<Picked[]>([])
  const receipt =
    board &&
    JSON.stringify([
      scope,
      board.source,
      board.provider_at,
      board.observed_at,
      ...metricKeys.map((key) => board.definitions[key].id),
    ])
  const available = picks.filter((p) => p.receipt === receipt)
  const rowSelection = Object.fromEntries(available.map(({ row }) => [row.address, true as const]))
  const hidden = board ? picks.length - available.length : 0

  const toggle = useCallback(
    (address: string) => {
      if (!board || !receipt) return
      const row = board.rows.find((r) => r.address === address)
      const matches = (p: Picked) => p.receipt === receipt
      setPicks((prev) => {
        if (prev.some((p) => matches(p) && p.row.address === address))
          return prev.filter((p) => !matches(p) || p.row.address !== address)
        if (!row || prev.filter(matches).length >= comparisonLimit) return prev
        return [...prev.filter(matches), { row, receipt }]
      })
    },
    [board, receipt]
  )

  return {
    rowSelection,
    rows: available.map((p) => p.row),
    hidden,
    toggle,
    canToggle: (address: string) => available.length < comparisonLimit || !!rowSelection[address],
    clear: () => setPicks([]),
  }
}

export type Selection = ReturnType<typeof useComparison>
