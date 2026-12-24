import { useState, useCallback, useLayoutEffect, useRef } from "react"
import type { Metric } from "../model/markets"

export const views = { table: "Rankings", chart: "Chart" }
type View = keyof typeof views

export function useRankingPanes(beforePaneChange: () => void) {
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
      let previous: boolean | undefined
      const update = () => {
        const next = singlePane()
        if (previous === next) return
        beforePaneChange()
        previous = next
        setNarrow(next)
      }
      update()
      const observer = new ResizeObserver(update)
      observer.observe(element)
      return () => {
        observer.disconnect()
        viewControls.current = null
      }
    },
    [beforePaneChange, singlePane]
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
  const observeSort = useCallback(
    (element: HTMLButtonElement) => {
      const fit = () => {
        if (element.id !== "rank-by-" + sort) setCompactSort(!element.getClientRects().length)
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
    },
    [sort]
  )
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

// A single Compare action moves between the toolbar and the sticky footer.
// Only carry focus across the move when the old instance actually owned it.
export function useComparisonFocus() {
  const moving = useRef(false)
  const origin = useRef<HTMLButtonElement | null>(null)
  const attachCompare = useCallback((button: HTMLButtonElement) => {
    if (moving.current && document.activeElement === document.body)
      button.focus({ preventScroll: true })
    moving.current = false
    return () => {
      moving.current = document.activeElement === button
    }
  }, [])

  function fromInspector(trigger: HTMLButtonElement) {
    if (!trigger.matches(":focus-visible")) return
    requestAnimationFrame(() => {
      const back = document.getElementById("back-to-trader")
      if (
        !back?.getClientRects().length ||
        trigger.getClientRects().length ||
        (document.activeElement !== document.body && document.activeElement !== trigger)
      )
        return
      origin.current = trigger
      back.focus()
    })
  }
  function restoreDetails(address?: string) {
    const trigger = origin.current
    origin.current = null
    requestAnimationFrame(() => {
      if (trigger?.getClientRects().length) trigger.focus()
      else {
        const row = document.getElementById("inspect-" + address)
        if (row?.getClientRects().length) row.focus()
        else document.getElementById("rankings-heading")?.focus()
      }
    })
  }
  return { attachCompare, fromInspector, restoreDetails }
}
