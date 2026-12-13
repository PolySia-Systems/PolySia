import { useQuery } from "@tanstack/react-query"
import type { Period } from "@/features/discovery/model/markets"
import { search } from "../model/scope"
import { fetchBoard } from "../data/board"
import { useRankingPage } from "../navigation/use-ranking-page"
import { useComparison } from "./comparison"

export function useRankings(savedPeriod: Period, narrow = false, visible = true) {
  const { focus, trail, advance, previous, ...route } = useRankingPage(savedPeriod, narrow)
  const { page } = route
  const query = useQuery({
    enabled: visible,
    staleTime: 30000,
    queryKey: ["rankings", search(page)],
    queryFn: ({ signal }) => fetchBoard(page, signal),
  })
  const board = query.data
  // Only an untouched ranking may default to its first wallet.
  const active = focus ? board?.rows.find((r) => r.address === focus) : board?.rows[0]
  const comparison = useComparison(board)

  const next = board?.next_cursor
  const cycle = !!next && trail.includes(next)
  return {
    ...route,
    query,
    active,
    comparison,
    missingWallet: focus && !active ? focus : null,
    isStale: board?.stale || query.isError,
    paging: {
      cycle,
      canAdvance: !!next && !cycle && !query.isFetching,
      number: page.cursor && !trail.length ? null : trail.length + 1,
      previous,
      advance: () => {
        if (next && !cycle) advance(next)
      },
    },
  }
}
