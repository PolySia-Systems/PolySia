import { useState } from "react"
import type { SavedComparison } from "@/domain/saved-comparison"

// In-memory only. The authenticated application unmounts on sign-out.
// Neither browser history nor persistent preferences receive the selection.
export function useComparisonLibrary() {
  const [groups, setGroups] = useState<SavedComparison[]>([])
  const [showGroups, show] = useState(false)
  const [notice, announce] = useState("")
  function save(group: SavedComparison) {
    const exists = groups.some((item) => item.key === group.key)
    if (!exists) setGroups((items) => [group, ...items])
    announce(exists ? "Already in this session’s library." : "Saved to this session’s library.")
    show(true)
  }
  function remove(key: string) {
    setGroups((items) => items.filter((item) => item.key !== key))
    announce("Comparison removed from this session.")
  }
  return { groups, showGroups, show, notice, save, remove }
}
