import { useState, useMemo } from "react"
import { instant } from "@/domain/instant"
import { matchingDefinitions } from "@/domain/ranking"
import type { Board, Trader } from "../model/markets"
export const comparisonLimit = 3
type Picked = { row: Trader; board: Board }
function compatible(a: Board, b: Board) {
  return (
    a.family === b.family &&
    a.period === b.period &&
    a.category === b.category &&
    a.source_id === b.source_id &&
    a.source_version === b.source_version &&
    matchingDefinitions(a.definitions, b.definitions)
  )
}
export function useComparison(board: Board | undefined) {
  const [picks, setPicks] = useState<Picked[]>([])
  return useMemo(() => {
    const available = board ? picks.filter((p) => compatible(board, p.board)) : []
    const hidden = board ? picks.length - available.length : 0
    const rowSelection = Object.fromEntries(
      available.map(({ row }) => [row.address, true as const])
    )
    function toggle(address: string) {
      if (!board || hidden) return
      const row = board.rows.find((r) => r.address === address)
      setPicks((prev) => {
        if (prev.some((p) => p.row.address === address))
          return prev.filter((p) => p.row.address !== address)
        if (!row || prev.length >= comparisonLimit) return prev
        return [...prev, { row, board }]
      })
    }
    return {
      rowSelection,
      picks: available,
      earlierSample: available.some(
        (p) => p.board.discovery && p.board.discovery.revision !== board?.discovery?.revision
      ),
      earlier:
        !!board &&
        available.some(
          (p) =>
            p.board.sort === board.sort &&
            board.rows.some((row) => row.address === p.row.address) &&
            instant(p.board.observed_at)! < instant(board.observed_at)!
        ),
      rows: available.map((p) => p.row),
      hidden,
      toggle,
      canToggle: (address: string) =>
        hidden === 0 && (available.length < comparisonLimit || !!rowSelection[address]),
      clear: () => setPicks([]),
    }
  }, [board, picks])
}
export type Selection = ReturnType<typeof useComparison>
