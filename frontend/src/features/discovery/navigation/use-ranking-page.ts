import { useLocation } from "@/platform/navigation/location"
import { useCallback, useEffect, useRef, useState } from "react"
import {
  defaultScope,
  marketScope,
  markets,
  periods,
  search,
  type Page,
  type Scope,
} from "../model/scope"
import {
  metrics,
  type Trader,
  type Market,
  type Period,
  type Metric,
} from "@/features/discovery/model/markets"
function readScope(period: Period, query: string): Page {
  const params = new URLSearchParams(query)
  const family = params.get("family") as Market
  const interval = params.get("period") as Period
  const topic = params.get("category") ?? "overall"
  const cursor = params.get("cursor")
  const sort = params.get("sort") as Metric
  const market = Object.hasOwn(markets, family) ? family : "predictions"
  return {
    ...marketScope(
      market,
      Object.hasOwn(periods, interval) ? interval : period,
      Object.hasOwn(metrics, sort) ? sort : "pnl",
      topic
    ),
    ...(cursor ? { cursor } : {}),
  }
}

export function useRankingPage(savedPeriod: Period, narrow: boolean) {
  const initial = defaultScope(savedPeriod)
  const { entry, push, replace, back } = useLocation()
  const page = readScope(initial.period, entry.search)
  const focus: string = entry.state?.inspected ?? ""
  const [panel, setPanel] = useState<"trader" | "compare" | null>(null)

  const rankStart = useRef<HTMLHeadingElement>(null)
  const { family, period, sort, category } = page
  const scope = search({ family, period, sort, category })
  useEffect(() => setPanel(null), [entry.key])

  function navigate(next: Page, trail: string[] = []) {
    push("?" + search(next), { trail })
    setPanel(null)
    if (page.cursor || next.cursor) rankStart.current?.focus()
  }

  function adjust(update: Partial<Scope>) {
    navigate({ family, period, sort, category, ...update })
  }
  function market(next: Market) {
    if (family !== next) adjust(marketScope(next, period, sort))
  }
  const highlight = useCallback(
    (row: Trader) => {
      replace({ inspected: row.address })
    },
    [replace]
  )
  // Keep the table's column renderers mounted across selection changes.
  const inspect = useCallback(
    (row: Trader) => {
      highlight(row)
      if (narrow) setPanel("trader")
    },
    [highlight, narrow]
  )
  const sortBy = useCallback(
    (key: Metric) => navigate({ family, period, sort: key, category }),
    [family, period, category, page.cursor, push]
  )
  const trail: string[] = entry.state?.trail ?? []

  return {
    page,
    scope,
    focus,
    panel,
    rankStart,
    highlight,
    market,
    sortBy,
    adjust,
    changed: scope !== search(initial) || Boolean(page.cursor),
    reset: () => navigate(initial),
    inspect,
    close: () => setPanel(null),
    compare: () => setPanel("compare"),
    trail,
    previous: () => (trail.length ? back() : adjust({})),
    advance: (cursor: string) => navigate({ ...page, cursor }, [...trail, page.cursor ?? ""]),
  }
}
