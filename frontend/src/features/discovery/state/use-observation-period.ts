import { useMemo, useState } from "react"
import { periodReadings, recordedWindow, type Question, type PeriodDays } from "../model/columns"
import { type Board, type Trader } from "../model/markets"
import type { ReplayOptions } from "./collection"

export function useObservationPeriod(
  board: Board | undefined,
  question: Question,
  retained: { board: Board; row: Trader }[],
  blocked: boolean
) {
  const [selected, select] = useState<PeriodDays | "full">()
  const selection = retained.map(({ row }) => row.address).join("/")
  const [chart, setChart] = useState<ReplayOptions & { selection: string }>()
  const options: ReplayOptions =
    chart?.selection === selection ? chart : { plot: "copy", omit: false }
  const supported =
    (question === "overview" || question === "all") &&
    !!board?.discovery &&
    (board.discovery.buyers.some((b) => b.automatic?.copy_result) ||
      retained.some(
        (p) =>
          p.board.discovery?.revision === board.discovery?.revision &&
          p.board.discovery?.buyers.some(
            (b) => b.address === p.row.address && b.automatic?.copy_result
          )
      ))
  const initial = useMemo(() => {
    if (!supported || !board) return
    const covered = (days: PeriodDays) =>
      board.rows.some((row) => recordedWindow({ board, row }, days)) ||
      retained.some(
        (p) => p.board.discovery?.revision === board.discovery?.revision && recordedWindow(p, days)
      )
    if (covered(30)) return 30
    if (covered(14)) return 14
  }, [board, retained, supported])
  const active = supported && selected !== "full" ? (selected ?? initial) : undefined
  const projected = useMemo(
    () => (board && active ? periodReadings(board, active, blocked) : undefined),
    [active, board, blocked]
  )
  return {
    supported,
    active,
    projected,
    savedWindow: selected ?? active ?? (supported ? ("full" as const) : undefined),
    options,
    setOptions: (next: ReplayOptions) => setChart({ ...next, selection }),
    restore: (
      selection: string,
      period: PeriodDays | "full" | undefined,
      options: ReplayOptions
    ) => {
      select(period)
      setChart({ selection, plot: options.plot, omit: options.omit })
    },
    choose: (period: PeriodDays | "full") => {
      select(period)
      setChart(undefined)
    },
    days: active ?? (selected === "full" ? 30 : (selected ?? 30)),
  }
}
