import { useLocation } from "@/platform/navigation/location"
import { useState, useCallback, useLayoutEffect, useMemo, useRef } from "react"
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

export function useRankingPage(
  savedPeriod: Period,
  singlePane: () => boolean,
  visible: boolean,
  restoreComparison: boolean
) {
  const { entry, push, pushView, replace, back } = useLocation()
  const focus: string = entry.state?.inspected ?? ""
  const visit = visible ? entry.state.visit : undefined
  const inspecting = visible && entry.state.traderVisit === visit
  // Opening comparison is transient. Paginating away must not leave a
  // dialog waiting to reopen on Forward. Only expansion owns a history entry.
  const [comparisonVisit, setComparisonVisit] = useState<string>()
  // A temporary access check hides this visit without navigating away.
  if (comparisonVisit && comparisonVisit !== entry.state.visit) setComparisonVisit(undefined)
  const comparing =
    visible &&
    (comparisonVisit === visit ||
      entry.state.fullComparisonVisit === visit ||
      (restoreComparison && !entry.state.comparisonDismissed))
  const chartOnly = visible && entry.state.chartVisit === visit
  const fullComparison = comparing && entry.state.fullComparisonVisit === visit
  const previous = useRef({ visit, chartOnly, focus })
  useLayoutEffect(() => {
    const earlier = previous.current
    previous.current = { visit, chartOnly, focus }
    if (earlier.visit === visit && earlier.chartOnly && !chartOnly && focus !== earlier.focus)
      replace({ inspected: earlier.focus })
  }, [chartOnly, visit, focus, replace])
  function expand(kind: "chart" | "comparison") {
    if (kind === "comparison") {
      if (fullComparison) back()
      else pushView({ fullComparisonVisit: visit })
      return
    }
    if (chartOnly) return back()
    pushView({ chartVisit: visit })
  }
  const last = useRef<{ visit: string; address: string } | null>(null)
  useLayoutEffect(() => {
    if (inspecting) {
      last.current = { visit, address: focus }
    } else if (last.current) {
      const previous = last.current
      last.current = null
      if (previous.visit === visit && focus !== previous.address)
        replace({ inspected: previous.address })
    }
  }, [inspecting, visit, focus, replace])
  const close = () => {
    if (inspecting || fullComparison) back()
    else {
      setComparisonVisit(undefined)
      if (restoreComparison) replace({ comparisonDismissed: true })
    }
  }
  // A new selection changes history state, but must not remount focused table cells.
  const { navigate, ...route } = useMemo(() => {
    const initial = defaultScope(savedPeriod)
    const page = readScope(initial.period, entry.search)
    const { cursor, ...filters } = page
    const scope = search(filters)
    function navigate(next: Page, trail: string[] = [], backTo?: "previousPage") {
      push("?" + search(next), { trail, backTo })
    }
    function adjust(update: Partial<Scope>) {
      navigate({ ...filters, ...update })
    }
    return {
      page,
      scope,
      adjust,
      navigate,
      market(next: Market) {
        if (filters.family !== next) adjust(marketScope(next, filters.period, filters.sort))
      },
      sortBy: (sort: Metric) => adjust({ sort }),
      changed: scope !== search(initial) || Boolean(cursor),
      reset: () => navigate(initial),
    }
  }, [savedPeriod, entry.search, push])

  const highlight = useCallback(
    (row: Trader) => {
      replace({ inspected: row.address })
    },
    [replace]
  )
  const inspect = useCallback(
    (row: Trader, preserveFocus = false) => {
      if (preserveFocus || singlePane()) {
        // Sample wallets belong to the research session. Retain the
        // previous leaderboard focus in this history entry.
        pushView({ inspected: preserveFocus ? focus : row.address, traderVisit: visit })
      } else highlight(row)
    },
    [highlight, singlePane, pushView, visit, focus]
  )
  const trail: string[] = entry.state?.trail ?? []

  return {
    ...route,
    freshEntry: !entry.search && !entry.state.context && !entry.state.explicitSource && !focus,
    resumePublication: useCallback(() => replace({}, "?source=buyers"), [replace]),
    buyerSource: new URLSearchParams(entry.search).get("source") === "buyers",
    changeSource(buyers: boolean) {
      const params = new URLSearchParams(entry.search)
      if (buyers) params.set("source", "buyers")
      else params.delete("source")
      push("?" + params, { trail, inspected: focus, explicitSource: true })
    },
    focus,
    discardInspection: useCallback(() => replace({ traderVisit: undefined }), [replace]),
    panel: inspecting ? "trader" : comparing ? "compare" : null,
    chartOnly,
    fullComparison,
    expand,
    highlight,
    inspect,
    close,
    compare: () => setComparisonVisit(visit),
    trail,
    previous: () => {
      if (entry.state?.backTo === "previousPage") return back()
      // The cursor trail survives a visit to other tools. Browser adjacency does not.
      navigate({ ...route.page, cursor: trail.at(-1) }, trail.slice(0, -1))
    },
    advance: (next: string) =>
      navigate(
        { ...route.page, cursor: next },
        [...trail, route.page.cursor ?? ""],
        "previousPage"
      ),
  }
}
