import { useState, useMemo } from "react"
import { instant } from "@/domain/instant"
import { matchingDefinitions } from "@/domain/ranking"
import { canScale, differenceText, signedScale } from "../model/amounts"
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

export function assessComparison(selection: Selection, board: Board, blocked: boolean) {
  const { picks, earlier, earlierSample } = selection
  const first = picks[0]?.board ?? board
  const clocks = new Set(
    picks.map((p) => [instant(p.board.observed_at), instant(p.board.provider_at)].join("/"))
  )
  const sorts = new Set(picks.map((p) => p.board.sort))
  const shared =
    clocks.size <= 1 &&
    sorts.size <= 1 &&
    picks.every((p) => p.board.stale === first.stale && p.board.source === first.source)
  const metric = first.sort
  const reason =
    blocked || first.stale || board.stale
      ? "Wait for a verified ranking."
      : earlier || earlierSample
        ? "Reselect traders from the current snapshot."
        : !shared || metric !== board.sort
          ? "Choose the same ranking and observation time."
          : picks.some(({ row }) => !canScale(row[metric] ?? ""))
            ? "A value is unavailable or outside the supported precision."
            : null
  const basis = { first, clocks, sorts, shared, metric, reason }
  if (reason || picks.length < 2) return { ...basis, gap: null }
  const ranked = picks
    .map(({ row }) => ({ row, value: signedScale(row[metric]!) }))
    .sort((a, b) => (a.value === b.value ? 0 : a.value > b.value ? -1 : 1))
  const [a, b] = ranked
  return {
    ...basis,
    gap: {
      first: a.row,
      next: b.row,
      tied: a.value === b.value,
      bothLosses: metric === "pnl" && a.value < 0n,
      value: differenceText(a.value - b.value),
    },
  }
}
