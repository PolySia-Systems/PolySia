import type { Directory, Target } from "@/domain/target"
import type { Destination } from "./destinations"
import { useLayoutEffect, useMemo, useState } from "react"

type Visit = {
  route: Destination
  parent?: string
  target?: Target
  run?: string
  anchor?: string
  scroll?: number
  expired?: boolean
  directory?: Directory
}

// Only opaque keys cross the History boundary. Editors and unresolved work stay in features.
function visitBook() {
  const entries = new Map<string, Visit>()
  function remember(key: string, value: Visit) {
    entries.delete(key)
    entries.set(key, value)
    if (entries.size > 32) entries.delete(entries.keys().next().value!)
  }
  function update(key: string, patch: Partial<Visit>) {
    const value = entries.get(key)
    if (value) entries.set(key, { ...value, ...patch })
  }
  return { remember, update, get: (key: string) => entries.get(key) }
}

export function useVisits(route: Destination, key: string, expected: boolean) {
  const [book] = useState(visitBook)
  const current = useMemo((): Visit => {
    const saved = book.get(key)
    return saved?.route === route ? saved : { route, expired: expected }
  }, [book, key, route, expected])
  useLayoutEffect(() => {
    book.remember(key, current)
    const { anchor, scroll } = current
    const reset = (row?: HTMLElement) => {
      if (scroll !== undefined) window.scrollTo(0, scroll)
      else if (route !== "discovery") window.scrollTo(0, 0)
      if (row) {
        row.focus({ preventScroll: true })
        row.scrollIntoView({ block: "nearest" })
      }
    }
    const restore = () => {
      const row = anchor && document.getElementById(anchor)
      if (!row || !row.getClientRects().length) return false
      reset(row)
      return true
    }
    const input = new AbortController()
    const watch = new MutationObserver(() => {
      if (restore()) stop()
    })
    function stop() {
      watch.disconnect()
      input.abort()
    }
    if (!restore()) {
      reset()
      // The anchor can require a lazy import and a fresh read. New input takes priority.
      if (anchor) {
        watch.observe(document.body, { childList: true, subtree: true, attributeFilter: ["id"] })
        for (const event of ["keydown", "pointerdown", "wheel"])
          window.addEventListener(event, stop, { signal: input.signal })
      }
    }
    const save = () => {
      book.update(key, { scroll: window.scrollY })
    }
    window.addEventListener("scroll", save)
    return () => {
      stop()
      window.removeEventListener("scroll", save)
    }
  }, [book, current, key, route])
  function next(destination: Destination, target?: Target, run?: string, anchor?: string) {
    const token = crypto.randomUUID()
    book.update(key, { scroll: window.scrollY, anchor })
    book.remember(token, { route: destination, target, run, parent: key })
    return token
  }
  return {
    current,
    previousVisit: current.parent ? book.get(current.parent) : undefined,
    next,
    saveDirectory: (directory: NonNullable<Visit["directory"]>) => {
      book.update(key, { directory })
    },
  }
}
