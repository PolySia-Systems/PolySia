import { useState, useCallback, useEffect } from "react"

// React receives one snapshot for the URL and the entry's transient state.
function snapshot() {
  return { search: location.search, state: history.state, key: location.href }
}
export function useLocation() {
  const [entry, setEntry] = useState(snapshot)
  useEffect(() => {
    const restore = () => setEntry(snapshot())
    window.addEventListener("popstate", restore)
    window.addEventListener("locationcommit", restore)
    return () => {
      window.removeEventListener("popstate", restore)
      window.removeEventListener("locationcommit", restore)
    }
  }, [])
  const push = useCallback((url: string, state: unknown) => {
    history.pushState(state, "", url)
    window.dispatchEvent(new Event("locationcommit"))
  }, [])
  const replace = useCallback((update: Record<string, unknown>) => {
    history.replaceState({ ...history.state, ...update }, "")
    window.dispatchEvent(new Event("locationcommit"))
  }, [])
  return { entry, push, replace, back: () => history.back() }
}
