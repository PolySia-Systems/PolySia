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
export function visitBook() {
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
    const row = anchor && document.getElementById(anchor)
    reset(row || undefined)
    // A cached page may appear after its lazy import. Stop on user input or departure.
    const watch = new MutationObserver(() => {
      const found = anchor && document.getElementById(anchor)
      if (found && found.getClientRects().length) {
        watch.disconnect()
        reset(found)
      }
    })
    if (anchor && !row)
      watch.observe(document.body, { childList: true, subtree: true, attributeFilter: ["id"] })
    const stop = () => watch.disconnect()
    const timeout = setTimeout(stop, 4000)
    window.addEventListener("keydown", stop)
    window.addEventListener("pointerdown", stop)
    const save = () => {
      book.update(key, { scroll: window.scrollY })
    }
    window.addEventListener("scroll", save)
    return () => {
      clearTimeout(timeout)
      stop()
      window.removeEventListener("keydown", stop)
      window.removeEventListener("pointerdown", stop)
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
