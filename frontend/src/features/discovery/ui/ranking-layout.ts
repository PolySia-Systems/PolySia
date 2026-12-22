import { useState, useCallback, useLayoutEffect, useRef } from "react"
import type { Metric } from "../model/markets"

export const views = { table: "Rankings", chart: "Chart" }
type View = keyof typeof views

export function useRankingPanes() {
  const [view, setView] = useState<View>("table")
  const [narrow, setNarrow] = useState(true)
  // The container query owns the breakpoint, including changes to root text size.
  const viewControls = useRef<HTMLDivElement | null>(null)
  // Keyboard activation can arrive before ResizeObserver delivers the new layout.
  const singlePane = useCallback(() => !!viewControls.current?.getClientRects().length, [])
  const chartRequested = useRef(false)
  const positionChart = useCallback(
    (region: HTMLElement | null) => {
      if (!region || !chartRequested.current) return
      const frame = requestAnimationFrame(() => {
        if (!chartRequested.current || !singlePane()) return
        chartRequested.current = false
        region.focus({ preventScroll: true })
        region.scrollIntoView({ block: "start" })
      })
      return () => cancelAnimationFrame(frame)
    },
    [singlePane]
  )
  const observeViewControls = useCallback(
    (element: HTMLDivElement) => {
      viewControls.current = element
      const update = () => setNarrow(singlePane())
      update()
      const observer = new ResizeObserver(update)
      observer.observe(element)
      return () => {
        observer.disconnect()
        viewControls.current = null
      }
    },
    [singlePane]
  )

  function chooseView(next: View) {
    setNarrow(singlePane())
    chartRequested.current = next === "chart" && view !== next
    setView(next)
  }
  return { view, narrow, singlePane, observeViewControls, chooseView, positionChart }
}

export function useRankingSort(sort: Metric, visible: boolean) {
  const sortMenu = useRef<HTMLDivElement>(null)
  const [compactSort, setCompactSort] = useState(false)
  const sortFocus = useRef<HTMLElement | null>(null)
  const previousHeader = useRef<HTMLButtonElement | null>(null)
  // Observe the actual column. The sidebar, table and view switch reflow independently.
  const observeSort = useCallback((element: HTMLButtonElement) => {
    const fit = () => {
      if (element.id === "rank-by-volume") setCompactSort(!element.getClientRects().length)
      if (!element.getClientRects().length && sortFocus.current === element)
        sortMenu.current?.querySelector<HTMLElement>('[role="combobox"]')?.focus()
    }
    const observer = new ResizeObserver(fit)
    observer.observe(element)
    const remember = () => {
      sortFocus.current = element
      previousHeader.current = element
    }
    const forget = () => {
      if (element.getClientRects().length) sortFocus.current = null
    }
    element.addEventListener("focus", remember)
    element.addEventListener("blur", forget)
    fit()
    return () => {
      observer.disconnect()
      element.removeEventListener("focus", remember)
      element.removeEventListener("blur", forget)
      if (sortFocus.current === element) sortFocus.current = null
    }
  }, [])
  useLayoutEffect(() => {
    const previous = sortFocus.current
    if (
      !previous ||
      !visible ||
      (document.activeElement !== document.body && document.activeElement !== previous)
    )
      return
    // Entering the rail can change table fit twice before paint. If the
    // intermediate target was already hidden, recover the original control.
    if (previous.getClientRects().length) {
      if (document.activeElement === document.body) previous.focus()
      return
    }
    if (compactSort) sortMenu.current?.querySelector<HTMLElement>('[role="combobox"]')?.focus()
    else
      (previousHeader.current?.isConnected
        ? previousHeader.current
        : document.getElementById("rank-by-" + sort)
      )?.focus()
  }, [compactSort, sort, visible])

  return {
    compactSort,
    observeSort,
    menuProps: {
      ref: sortMenu,
      onFocus: (event: React.FocusEvent<HTMLDivElement>) => {
        sortFocus.current = event.target
      },
      onBlur: (event: React.FocusEvent<HTMLDivElement>) => {
        if (event.target.getClientRects().length) sortFocus.current = null
      },
    },
  }
}
