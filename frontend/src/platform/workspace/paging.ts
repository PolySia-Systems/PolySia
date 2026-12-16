import { useState } from "react"
type Directory = { pages: string[]; filter: string }
export type Browse = { directory?: Directory; remember: (view: Directory) => void }
export function usePage(restore?: Browse, visit?: string) {
  const initial = {
    visit,
    pages: restore?.directory?.pages ?? [],
    filter: restore?.directory?.filter ?? "",
  }
  const [view, save] = useState(initial)
  if (visit && view.visit !== visit) save(initial)
  const { pages: trail, filter: text } = view
  function set(pages: string[], filter = text) {
    save({ visit, pages, filter })
    restore?.remember({ pages, filter })
  }
  const lookup = text.trim().toLowerCase()
  return {
    text,
    lookup,
    exactId: /^[a-f0-9]{8}(-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(lookup),
    filter: (value: string) => set(trail, value),
    cursor: trail.at(-1),
    page: trail.length + 1,
    first: () => set([]),
    back: () => set(trail.slice(0, -1)),
    cycle: (next?: string | null) => !!next && trail.includes(next),
    more: (cursor: string) => {
      if (!trail.includes(cursor)) set([...trail, cursor])
    },
  }
}
