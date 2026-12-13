import { useState, useCallback } from "react"
import { metricKeys, type Board, type Trader } from "../model/markets"
export const comparisonLimit = 3
type Picked = { row: Trader; board: Board }
function compatible(a: Board, b: Board) {
  return (
    a.family === b.family &&
    a.period === b.period &&
    a.category === b.category &&
    a.source === b.source &&
    metricKeys.every((key) => {
      const x = a.definitions[key],
        y = b.definitions[key]
      return x.id === y.id && x.unit === y.unit && x.meaning === y.meaning
    })
  )
}
export function useComparison(board: Board | undefined) {
  const [picks, setPicks] = useState<Picked[]>([])
  const available = board ? picks.filter((p) => compatible(board, p.board)) : []
  const hidden = board ? picks.length - available.length : 0
  const rowSelection = Object.fromEntries(available.map(({ row }) => [row.address, true as const]))
  const toggle = useCallback(
    (address: string) => {
      if (!board || hidden) return
      const row = board.rows.find((r) => r.address === address)
      setPicks((prev) => {
        if (prev.some((p) => p.row.address === address))
          return prev.filter((p) => p.row.address !== address)
        if (!row || prev.length >= comparisonLimit) return prev
        return [...prev, { row, board }]
      })
    },
    [board, hidden]
  )
  return {
    rowSelection,
    picks: available,
    rows: available.map((p) => p.row),
    hidden,
    toggle,
    canToggle: (address: string) =>
      hidden === 0 && (available.length < comparisonLimit || !!rowSelection[address]),
    clear: () => setPicks([]),
  }
}
export type Selection = ReturnType<typeof useComparison>
