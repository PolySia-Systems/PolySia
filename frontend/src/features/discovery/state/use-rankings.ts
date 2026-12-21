import { useLayoutEffect, useState } from "react"
import { useQuery, useQueryClient } from "@tanstack/react-query"
import { hasVolume, type Board, type Period } from "@/features/discovery/model/markets"
import { search } from "../model/scope"
import { fetchBoard } from "../data/board"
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
  const board = query.data
  // Only the sibling sort can supply the intrinsic header layout during a
  // cold sort. It is never a result for the new ranking or an action source.
  const pendingSort =
    visible && query.isPending && hasVolume(page.family)
      ? client.getQueryData<Board>([
          "rankings",
          search({ ...page, sort: page.sort === "volume" ? "pnl" : "volume" }),
        ])
      : undefined
  // A displayed default is an inspection too. Pin it to this history entry
  // before a refresh can transfer open evidence or a command to a new leader.
  const active = focus ? board?.rows.find((r) => r.address === focus) : board?.rows[0]
  const { highlight } = route
  useLayoutEffect(() => {
    if (visible && !focus && active) highlight(active)
  }, [visible, focus, active, highlight])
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
    query,
    pendingSort,
    activation,
    active,
    comparison,
    missingWallet: board && focus && !active ? focus : null,
    isStale: board?.stale || query.isError,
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
