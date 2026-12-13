import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from "react"
import { useQuery } from "@tanstack/react-query"
import {
  marketScope,
  defaultScope,
  type Trader,
  type Market,
  type Metric,
  type Page,
  type Scope,
  type Period,
} from "./market"
import { readScope, fetchBoard, search } from "./research"
import { useComparison } from "./comparison"
const compact = matchMedia("(max-width: 960px)")
function observeSize(onChange: () => void) {
  compact.addEventListener("change", onChange)
  return () => compact.removeEventListener("change", onChange)
}

export function useRankings(savedPeriod: Period) {
  const initial = defaultScope(savedPeriod)
  const [page, setPage] = useState(() => readScope(initial.period))
  const narrow = useSyncExternalStore(observeSize, () => compact.matches)
  const [focus, setFocus] = useState<string>(() => history.state?.inspected ?? "")
  const [panel, setPanel] = useState<"trader" | "compare" | null>(null)

  const rankStart = useRef<HTMLHeadingElement>(null)
  const { family, period, sort, category } = page
  const scope = search({ family, period, sort, category })
  const query = useQuery({
    queryKey: ["rankings", search(page)],
    queryFn: ({ signal }) => fetchBoard(page, signal),
  })
  const board = query.data
  const inspected = board?.rows.find((r) => r.address === focus)
  const active = inspected ?? board?.rows[0]
  const comparison = useComparison(board, scope)
  useEffect(() => {
    const restore = () => {
      setPage(readScope(initial.period))
      setFocus(history.state?.inspected ?? "")
      setPanel(null)
    }
    window.addEventListener("popstate", restore)
    return () => window.removeEventListener("popstate", restore)
  }, [initial.period])

  function navigate(next: Page, trail: string[] = []) {
    history.pushState({ trail }, "", "/?" + search(next))
    setPage(next)
    setFocus("")
    setPanel(null)
    if (page.cursor || next.cursor) rankStart.current?.focus()
  }

  function adjust(update: Partial<Scope>) {
    navigate({ family, period, sort, category, ...update })
  }
  function market(next: Market) {
    if (family !== next) adjust(marketScope(next, period, sort))
  }
  const highlight = useCallback((row: Trader) => {
    setFocus(row.address)
    history.replaceState({ ...history.state, inspected: row.address }, "")
  }, [])
  const inspect = useCallback(
    (row: Trader) => {
      highlight(row)
      if (compact.matches) {
        setPanel("trader")
      }
    },
    [highlight]
  )
  const sortBy = useCallback(
    (key: Metric) => navigate({ family, period, sort: key, category }),
    [family, period, category, page.cursor]
  )
  const trail: string[] = history.state?.trail ?? []
  const next = board?.next_cursor
  const cycle = !!next && trail.includes(next)
  const changed = scope !== search(initial) || Boolean(page.cursor)
  const isStale = board?.stale || query.isError

  return {
    rankStart,
    page,
    scope,
    query,
    active,
    inspectionMissing: !!focus && !inspected,
    comparison,
    isStale,
    changed,
    narrow,
    inspect,
    highlight,
    market,
    sortBy,
    adjust,
    reset: () => navigate(initial),
    paging: {
      cycle,
      canAdvance: !!next && !cycle && !query.isFetching,
      number: page.cursor && !trail.length ? null : trail.length + 1,
      previous: () => (trail.length ? history.back() : adjust({})),
      advance: () => {
        if (next && !cycle) navigate({ ...page, cursor: next }, [...trail, page.cursor ?? ""])
      },
    },
    panel,
    close: () => setPanel(null),
    compare: () => setPanel("compare"),
  }
}
