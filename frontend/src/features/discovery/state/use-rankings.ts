import { useLayoutEffect, useState } from "react"
import { useQuery, useQueryClient } from "@tanstack/react-query"
import type { Board, Period } from "@/features/discovery/model/markets"
import { defaultScope, search } from "../model/scope"
import { fetchBoard } from "../data/board"
import type { FieldId } from "../model/columns"
import { useSample } from "./use-sample"
import { useRankingPage } from "../navigation/use-ranking-page"
import { useComparison } from "./comparison"

export function useRankings(
  savedPeriod: Period,
  singlePane = () => false,
  visible = true,
  restoreComparison = false,
  resumePublished = false
) {
  const { focus, trail, advance, previous, ...route } = useRankingPage(
    savedPeriod,
    singlePane,
    visible,
    restoreComparison
  )
  const { page, buyerSource, freshEntry, resumePublication } = route
  const [opening, start] = useState(resumePublished && freshEntry && visible)
  const resolveDefault = opening && freshEntry && visible
  const discovery = useSample(visible && (buyerSource || resolveDefault))
  const { sample, subject, setSubject } = discovery
  // Only resume verified local evidence on entry. Explicit URLs and subsequent
  // navigation always win. Failure or no observation opens the public ranking.
  if (opening && (!resolveDefault || discovery.error || (discovery.status && !sample?.rows.length)))
    start(false)
  useLayoutEffect(() => {
    if (resolveDefault && sample?.discovery && sample.rows.length && !discovery.error)
      resumePublication()
  }, [resolveDefault, sample, discovery.error, resumePublication])
  const client = useQueryClient()
  const query = useQuery({
    enabled: visible && !buyerSource && !resolveDefault,
    staleTime: 30000,
    queryKey: ["rankings", search(page)],
    queryFn: ({ signal }) => fetchBoard(page, signal),
  })
  const result = buyerSource ? sample : undefined
  // A buyer sheet belongs to the exact snapshot and wallet opened in this tab.
  // Restoring browser history alone cannot authorize a different row's actions.
  const [openedBuyer, setOpenedBuyer] = useState<{
    board: Board
    address: string
    metric?: FieldId
  }>()
  const board: Board | undefined = buyerSource ? result : query.data
  // A displayed default is an inspection too. Pin it to this history entry
  // before a refresh can transfer open evidence or a command to a new leader.
  const inspected = result ? subject : focus
  const active = inspected ? board?.rows.find((r) => r.address === inspected) : board?.rows[0]
  const { highlight } = route
  useLayoutEffect(() => {
    if (visible && !result && !focus && active) highlight(active)
  }, [visible, result, focus, active, highlight])
  // An all-time leaderboard and a buyer sample can share the same source
  // dimensions. Keep each source's own picks, even when wallet IDs coincide.
  const rankings = useComparison(query.data)
  const buyers = useComparison(result)
  const comparison = buyerSource ? buyers : rankings
  const [rejected, setRejected] = useState<{ board: Board; surface: string; address?: string }>()
  function activation(surface: "table" | "chart" | "sheet") {
    return {
      address: rejected?.address,
      feedback:
        rejected?.board === board && rejected?.surface === surface
          ? "Rankings changed. Check the trader and try again."
          : "",
      reject: (address?: string) => {
        if (board) setRejected({ board, surface, address })
      },
      clearFeedback: () => setRejected(undefined),
    }
  }

  const loaded = new Set(board?.rows.map((r) => r.address))
  for (const cursor of trail) {
    const prior = client.getQueryData<Board>(["rankings", search({ ...page, cursor })])
    prior?.rows.forEach((row) => loaded.add(row.address))
  }
  const next = board?.next_cursor
  const cycle = !!next && trail.includes(next)
  return {
    ...route,
    inspectedMetric: openedBuyer?.metric,
    buyerInspected:
      !!result && openedBuyer?.board === result && openedBuyer.address === active?.address,
    page: buyerSource ? { ...defaultScope("all"), cursor: undefined } : page,
    inspect(row: Board["rows"][number], trigger: HTMLButtonElement, metric?: FieldId) {
      if (result) {
        setSubject(row.address)
        setOpenedBuyer({ board: result, address: row.address, metric })
      }
      route.inspect(row, trigger, !!result)
    },
    step(row: Board["rows"][number]) {
      if (result) {
        setSubject(row.address)
        setOpenedBuyer({ board: result, address: row.address, metric: openedBuyer?.metric })
      }
      route.step(row, !!result)
    },
    highlight: result ? (row: Board["rows"][number]) => setSubject(row.address) : highlight,
    discovery,
    board,
    query,
    activation,
    active,
    comparison,
    missingWallet: board && inspected && !active ? inspected : null,
    isStale: result ? !!(discovery.error || discovery.pageError) : board?.stale || query.isError,
    paging: {
      cycle,
      distinct: loaded.size,
      canAdvance: !!next && !cycle && !query.isFetching,
      number: page.cursor && !trail.length ? null : trail.length + 1,
      previous,
      advance: () => {
        if (next && !cycle) advance(next)
      },
    },
  }
}

export type Activation = ReturnType<ReturnType<typeof useRankings>["activation"]>
