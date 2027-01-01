import { useState, useCallback, useEffect } from "react"

// React receives one snapshot for the URL and the entry's transient state.
function snapshot() {
  if (!history.state?.visit)
    history.replaceState({ ...history.state, visit: crypto.randomUUID() }, "")
  return { search: location.search, state: history.state }
}
export function useLocation(onTraverse?: () => void) {
  const [entry, setEntry] = useState(snapshot)
  useEffect(() => {
    const restore = (event: Event) => {
      setEntry(snapshot())
      if (event.type === "popstate") onTraverse?.()
    }
    history.scrollRestoration = "manual"
    window.addEventListener("popstate", restore)
    window.addEventListener("locationcommit", restore)
    return () => {
      window.removeEventListener("popstate", restore)
      window.removeEventListener("locationcommit", restore)
    }
  }, [onTraverse])
  const push = useCallback((url: string, state: unknown) => {
    history.pushState(state, "", url)
    window.dispatchEvent(new Event("locationcommit"))
  }, [])
  const replace = useCallback((update: Record<string, unknown>, search?: string) => {
    history.replaceState({ ...history.state, ...update }, "", search ?? location.href)
    window.dispatchEvent(new Event("locationcommit"))
  }, [])
  const pushView = useCallback(
    (update: Record<string, unknown>) => {
      push(location.href, { ...history.state, ...update })
    },
    [push]
  )
  return { entry, push, pushView, replace, back: () => history.back() }
}
