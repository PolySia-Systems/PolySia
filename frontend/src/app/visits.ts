import type { Directory, Target } from "@/domain/target"
import type { Destination } from "./destinations"
import { useLayoutEffect, useMemo, useState } from "react"

type Visit = {
  route: Destination
  parent?: string
  target?: Target
  buyerReview?: Target
  run?: string
  anchor?: string
  editorField?: string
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

export function useVisits(route: Destination, key: string, expected: boolean, signedIn: boolean) {
  const [book] = useState(visitBook)
  const [dismissed, dismiss] = useState<Target>()
  const current = useMemo((): Visit => {
    const saved = book.get(key)
    return saved?.route === route ? saved : { route, expired: expected }
  }, [book, key, route, expected])
  useLayoutEffect(() => {
    book.remember(key, current)
    const { anchor, editorField, scroll } = current
    const reset = (row?: HTMLElement) => {
      // New visits start at the overview. History and explicit return anchors
      // retain their own reading position, including Discovery.
      window.scrollTo(0, scroll ?? 0)
      if (row) {
        row.focus({ preventScroll: true })
        row.scrollIntoView({ block: "nearest" })
      }
    }
    const source = current.parent ? book.get(current.parent)?.anchor : undefined
    const entry =
      signedIn &&
      !anchor &&
      !editorField &&
      scroll === undefined &&
      (route === "discovery" || (route === "wallets" && source?.startsWith("inspect-account-")))
    const restore = () => {
      if (entry) {
        const start = document.querySelector<HTMLElement>("main [data-entry-decision]")
        if (!start || !start.getClientRects().length) return false
        if (start.dataset.entryDecision === "normal") return true
        const end = document.querySelector<HTMLElement>("main [data-entry-end]")
        if (!end || !end.getClientRects().length) return false
        // Align the decision once on explicit entry. Never move a return
        // anchor or chase later polls, text resizing or a change of selection.
        if (end.getBoundingClientRect().bottom > window.innerHeight)
          start.scrollIntoView({ block: "start" })
        return true
      }
      const row = anchor
        ? document.getElementById(anchor)
        : editorField &&
          Array.from(document.getElementsByName(editorField)).find(
            (element) =>
              element.closest("main") &&
              element.getClientRects().length &&
              !element.matches(":disabled")
          )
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
    if (entry) reset()
    if (!restore()) {
      if (!entry) reset()
      // The anchor can require a lazy import and a fresh read. New input takes priority.
      if (anchor || editorField || entry) {
        watch.observe(document.body, {
          childList: true,
          subtree: true,
          attributeFilter: ["id", "name", "disabled", "data-entry-decision", "data-entry-end"],
        })
        for (const event of ["keydown", "pointerdown", "wheel", "touchstart"])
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
  }, [book, current, key, route, signedIn])
  function next(destination: Destination, target?: Target, run?: string, anchor?: string) {
    const token = crypto.randomUUID()
    // A linked return overrides the editor's last position for this visit.
    book.update(key, {
      scroll: window.scrollY,
      buyerReview:
        route === "discovery" && target?.origin === "Buyer research" ? target : undefined,
      ...(!anchor && route === "builder" ? {} : { anchor, editorField: undefined }),
    })
    book.remember(token, { route: destination, target, run, parent: key })
    return token
  }
  return {
    current,
    restoreReview:
      current.anchor === "buyer-budget" && current.buyerReview && current.buyerReview !== dismissed
        ? {
            target: current.buyerReview,
            dismiss: () => {
              dismiss(current.buyerReview)
              book.update(key, { buyerReview: undefined, anchor: undefined })
            },
          }
        : undefined,
    reviewStanding: (address: string) => {
      if (!current.parent) return
      const previous = book.get(current.parent)
      if (
        previous?.route === "discovery" &&
        current.target &&
        current.target.picks.length === 1 &&
        current.target.picks[0].address === address
      )
        book.update(current.parent, {
          anchor:
            (current.target.origin === "Comparison" ? "comparison-standing-" : "standing-") +
            address,
        })
    },
    previousVisit: current.parent ? book.get(current.parent) : undefined,
    next,
    rememberEditor: (field: HTMLElement) => {
      // Write the logical position directly to this visit, independent of scrolling.
      if ((field instanceof HTMLInputElement || field instanceof HTMLTextAreaElement) && field.name)
        book.update(key, { editorField: field.name, anchor: undefined })
      else if (field.hasAttribute("data-visit-anchor") && field.id)
        book.update(key, { anchor: field.id, editorField: undefined })
    },
    saveDirectory: (directory: NonNullable<Visit["directory"]>) => {
      book.update(key, { directory })
    },
  }
}
