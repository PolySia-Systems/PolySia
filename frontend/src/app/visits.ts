import type { Directory, Target } from "@/domain/target"
import type { Destination } from "./destinations"
import { useLayoutEffect, useMemo, useState } from "react"

type Visit = {
  route: Destination
  parent?: string
  target?: Target
  buyerReview?: Target
  run?: string
  standing?: { source: Target["origin"]; address: string }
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

export function useVisits(route: Destination, key: string, expected: boolean) {
  const [book] = useState(visitBook)
  const [dismissed, dismiss] = useState<Target>()
  const current = useMemo((): Visit => {
    const saved = book.get(key)
    return saved?.route === route ? saved : { route, expired: expected }
  }, [book, key, route, expected])
  useLayoutEffect(() => {
    book.remember(key, current)
  }, [book, current, key])
  function next(
    destination: Destination,
    target?: Target,
    run?: string,
    anchor?: string,
    scroll?: number
  ) {
    const token = crypto.randomUUID()
    // A linked return overrides the editor's last position for this visit.
    book.update(key, {
      scroll,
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
      current.buyerReview && current.buyerReview !== dismissed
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
          standing: { source: current.target.origin, address },
        })
    },
    previousVisit: current.parent ? book.get(current.parent) : undefined,
    next,
    rememberEditor: (editorField: string) => book.update(key, { editorField, anchor: undefined }),
    rememberAnchor: (anchor: string) => book.update(key, { anchor, editorField: undefined }),
    rememberScroll: (scroll: number) => book.update(key, { scroll }),
    saveDirectory: (directory: NonNullable<Visit["directory"]>) => {
      book.update(key, { directory })
    },
  }
}
