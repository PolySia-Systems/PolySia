import { useSyncExternalStore } from "react"
import { useQuery } from "@tanstack/react-query"
import type { Period } from "@/features/discovery/model/markets"
import { search } from "../model/scope"
import { fetchBoard } from "../data/board"
import { useRankingPage } from "../navigation/use-ranking-page"
import { useComparison } from "./comparison"
const compact = matchMedia("(max-width: 960px)")
function observeSize(onChange: () => void) {
  compact.addEventListener("change", onChange)
  return () => compact.removeEventListener("change", onChange)
}

export function useRankings(savedPeriod: Period) {
  const narrow = useSyncExternalStore(observeSize, () => compact.matches)
  const { focus, trail, advance, previous, ...route } = useRankingPage(savedPeriod, narrow)
  const { page, scope } = route
  const query = useQuery({
    queryKey: ["rankings", search(page)],
    queryFn: ({ signal }) => fetchBoard(page, signal),
  })
  const board = query.data
  const inspected = board?.rows.find((r) => r.address === focus)
  const active = inspected ?? board?.rows[0]
  const comparison = useComparison(board, scope)

  const next = board?.next_cursor
  const cycle = !!next && trail.includes(next)
  return {
    ...route,
    query,
    active,
    comparison,
    narrow,
    inspectionMissing: !!focus && !inspected,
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
