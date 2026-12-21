import { useLayoutEffect, useState } from "react"
import { useQuery, useQueryClient } from "@tanstack/react-query"
import type { Board, Period } from "@/features/discovery/model/markets"
import { search } from "../model/scope"
import { fetchBoard, findTraders } from "../data/board"
import { useAction } from "@/platform/workspace/action"
import { defaultScope } from "../model/scope"
import { useRankingPage } from "../navigation/use-ranking-page"
import { useComparison } from "./comparison"

export function useRankings(
  savedPeriod: Period,
  singlePane = () => false,
  visible = true,
  restoreComparison = false
) {
  const { focus, trail, advance, previous, ...route } = useRankingPage(
    savedPeriod,
    singlePane,
    visible,
    restoreComparison
  )
  const { page } = route
  const client = useQueryClient()
  const query = useQuery({
    enabled: visible,
    staleTime: 30000,
    queryKey: ["rankings", search(page)],
    queryFn: ({ signal }) => fetchBoard(page, signal),
  })
  const [advanced, setAdvanced] = useState(false)
  const [sample, setSample] = useState<Board>()
  const [subject, setSubject] = useState<string>()
  const acquisition = useAction(findTraders)
  const result = advanced ? sample : undefined
  const board: Board | undefined = result ?? query.data
  // A displayed default is an inspection too. Pin it to this history entry
  // before a refresh can transfer open evidence or a command to a new leader.
  const inspected = result ? subject : focus
  const active = inspected ? board?.rows.find((r) => r.address === inspected) : board?.rows[0]
  const { highlight } = route
  useLayoutEffect(() => {
    if (visible && !result && !focus && active) highlight(active)
  }, [visible, result, focus, active, highlight])
  const comparison = useComparison(board)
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
    page: result ? { ...defaultScope("all"), cursor: undefined } : page,
    inspect(row: Board["rows"][number], trigger: HTMLButtonElement) {
      if (result) setSubject(row.address)
      if (!result || singlePane()) route.inspect(row, trigger)
    },
    step: result ? (row: Board["rows"][number]) => setSubject(row.address) : route.step,
    highlight: result ? (row: Board["rows"][number]) => setSubject(row.address) : highlight,
    discovery: {
      advanced,
      setAdvanced,
      sample,
      pending: acquisition.isPending,
      error: acquisition.error,
      async scan() {
        const found = await acquisition.run(undefined)
        if (found) {
          setSubject((current) => current ?? found.rows[0]?.address)
          setSample(found)
        }
      },
    },
    board,
    query,
    activation,
    active,
    comparison,
    missingWallet: board && inspected && !active ? inspected : null,
    isStale: result ? !!acquisition.error : board?.stale || query.isError,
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
