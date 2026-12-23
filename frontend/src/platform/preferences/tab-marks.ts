import { useState } from "react"

// Only explicit marks on public list entries belong here. Never persist
// lookup text, receipts, comparison evidence or unfinished decisions.
export function useTabMarks(key: string, valid: (id: string) => boolean) {
  const [marks, setMarks] = useState<ReadonlySet<string>>(() => {
    try {
      const ids: unknown = JSON.parse(sessionStorage.getItem(key) ?? "[]")
      if (Array.isArray(ids) && ids.every((id) => typeof id === "string" && valid(id)))
        return new Set(ids)
    } catch {
      /* Storage is optional. */
    }
    return new Set<string>()
  })
  function toggle(id: string) {
    if (!valid(id)) return
    const next = new Set(marks)
    if (!next.delete(id)) next.add(id)
    setMarks(next)
    try {
      if (next.size) sessionStorage.setItem(key, JSON.stringify([...next]))
      else sessionStorage.removeItem(key)
    } catch {
      /* Retain the current document's marks if storage is blocked. */
    }
  }
  return [marks, toggle] as const
}
