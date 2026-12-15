import { useState, useCallback, useEffect } from "react"
import { useProtect } from "./action"

type Activity = { request: string; at: string; result?: string }

// One logical control per target until its current state can be inspected.
// Keep this with the owning feature, independent of the lifetime of a detail view.
export function useControlActivity() {
  const [records, set] = useState<Record<string, Activity>>({})
  useProtect(Object.values(records).some((entry) => !entry.result))
  const settle = useCallback((id: string, seen: Activity) => {
    set((all) => {
      if (all[id] !== seen) return all
      const next = { ...all }
      delete next[id]
      return next
    })
  }, [])
  function begin(id: string, request: string) {
    const entry = { request, at: new Date().toISOString() }
    set((all) => ({ ...all, [id]: entry }))
    return (result: string) =>
      set((all) => (all[id] === entry ? { ...all, [id]: { ...entry, result } } : all))
  }
  return { records, begin, settle }
}
export type ControlActivity = ReturnType<typeof useControlActivity>

export function useControlResult(
  { records, settle }: ControlActivity,
  id: string,
  blocked: boolean
) {
  const current = records[id]
  useEffect(() => {
    if (current?.result && !blocked) return () => settle(id, current)
  }, [current, blocked, id, settle])
  return current
}
