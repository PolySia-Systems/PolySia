import { useState, useMemo } from "react"
import { instant } from "@/domain/instant"
import { matchingDefinitions } from "@/domain/ranking"
import { differenceText, trySignedScale } from "@/domain/amounts"
import { evidenceSource, metrics, type Board, type Trader } from "../model/markets"
export const comparisonLimit = 3
type Picked = { row: Trader; board: Board }
export function compatible(a: Board, b: Board) {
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
  const [previewClosed, setPreviewClosed] = useState(false)
  return useMemo(() => {
    const available = board ? picks.filter((p) => compatible(board, p.board)) : []
    const hidden = board ? picks.length - available.length : 0
    const rowSelection = Object.fromEntries(
      available.map(({ row }) => [row.address, true as const])
    )
    function canToggle(address: string) {
      return hidden === 0 && (available.length < comparisonLimit || !!rowSelection[address])
    }
    function toggleLabel(address: string) {
      if (hidden)
        return hidden === 1 ? "1 pick in another ranking" : hidden + " picks in another ranking"
      if (!canToggle(address)) return comparisonLimit + " traders selected"
      return rowSelection[address] ? "Remove from comparison" : "Add to comparison"
    }
    function toggle(address: string) {
      if (!board || hidden) return
      const row = board.rows.find((r) => r.address === address)
      setPreviewClosed(false)
      setPicks((prev) => {
        if (prev.some((p) => p.row.address === address))
          return prev.filter((p) => p.row.address !== address)
        if (!row || prev.length >= comparisonLimit) return prev
        return [...prev, { row, board }]
      })
    }
    return {
      restore: setPicks,
      rowSelection,
      hiddenBoard: hidden ? picks[0]?.board : undefined,
      previewClosed,
      closePreview: () => setPreviewClosed(true),
      picks: available,
      earlierSample: available.some(
        (p) => p.board.discovery && p.board.discovery.revision !== board?.discovery?.revision
      ),
      earlier:
        !!board &&
        available.some(
          (p) =>
            !p.board.discovery &&
            p.board.sort === board.sort &&
            board.rows.some((row) => row.address === p.row.address) &&
            instant(p.board.observed_at)! < instant(board.observed_at)!
        ),
      rows: available.map((p) => p.row),
      hidden,
      toggle,
      canToggle,
      toggleLabel,
      clear: () => setPicks([]),
    }
  }, [board, picks, previewClosed])
}
export type Selection = ReturnType<typeof useComparison>

export function assessComparison(selection: Selection, board: Board, blocked: boolean) {
  const { picks, earlier, earlierSample } = selection
  const first = picks[0]?.board ?? board
  const sources = picks.map(({ row, board }) => evidenceSource(board, row.address))
  const clocks = new Set(
    sources.map((s) => [instant(s.observed_at), instant(s.provider_at)].join("/"))
  )
  const sorts = new Set(picks.map((p) => p.board.sort))
  const shared =
    clocks.size <= 1 &&
    sorts.size <= 1 &&
    sources.every(
      (s) =>
        s.stale === first.stale &&
        s.source === sources[0].source &&
        s.discovery?.revision === first.discovery?.revision
    )
  const metric = first.sort
  const values = picks.flatMap(({ row }) => {
    const value = trySignedScale(row[metric])
    return value === undefined ? [] : [{ row, value }]
  })
  const missing = picks.filter(({ row }) => row[metric] == null).length
  const unsupported = picks.length - values.length - missing
  const reason =
    first.stale || board.stale || picks.some((p) => p.board.stale)
      ? "The data is stale. Refresh and reselect the traders."
      : blocked
        ? "Wait for a verified ranking."
        : earlier || earlierSample
          ? "Reselect traders from the current snapshot."
          : !shared || metric !== board.sort
            ? "Choose the same ranking and observation time."
            : values.length !== picks.length
              ? [
                  missing &&
                    `${metrics[metric]} unavailable for ${missing} of ${picks.length} traders. Choose traders with a reported value.`,
                  unsupported &&
                    `${metrics[metric]} outside supported precision for ${unsupported} of ${picks.length} traders. No values were rounded to compare them.`,
                ]
                  .filter(Boolean)
                  .join(" ")
              : null
  const basis = { first, clocks, sorts, shared, metric, reason }
  if (reason || picks.length < 2) return { ...basis, gap: null }
  const ranked = values.sort((a, b) => (a.value === b.value ? 0 : a.value > b.value ? -1 : 1))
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

export function selectedAddresses(
  publication: NonNullable<Board["discovery"]>["publication"],
  picks: readonly { board: Board; row: Trader }[]
) {
  const sameSample =
    publication &&
    picks.every(({ board }) => {
      const pick = board.discovery?.publication
      return (
        pick?.reference === publication.reference &&
        pick.cycle === publication.cycle &&
        pick.revision === publication.revision
      )
    })
  return sameSample ? picks.map(({ row }) => row.address) : []
}
