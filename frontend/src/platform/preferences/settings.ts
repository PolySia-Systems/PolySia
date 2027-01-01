import { useCallback, useLayoutEffect, useState, useRef } from "react"
import { useQuery, useQueryClient } from "@tanstack/react-query"
import {
  displayPreferences,
  preferencesQuery,
  readBack,
  workspaceQuery,
  type ResearchWorkspace,
} from "@/platform/workspace/query"

type Appearance = ResearchWorkspace["preferences"]["appearance"]
export function usePreferences(compact = false) {
  const full = useQuery({ ...workspaceQuery, enabled: !compact })
  const narrow = useQuery({ ...preferencesQuery, enabled: compact || full.isError })
  const current =
    narrow.data && (!full.data || narrow.data.revision > full.data.revision)
      ? narrow.data
      : full.data
  const result = compact ? narrow : full
  return {
    ...result,
    data: current && displayPreferences(current),
    recovery: !full.isSuccess && (full.isError || narrow.isFetched || narrow.isFetching),
    independentSettings: narrow.isSuccess,
    retrySettings: narrow.refetch,
  }
}

// Keep the tab override independent of the renderer.
export function useTabAppearance(data: ReturnType<typeof usePreferences>["data"]) {
  const key = "polysia.appearance"
  const [override, setOverride] = useState<Appearance | undefined>(() => {
    try {
      const choice = sessionStorage.getItem(key)
      if (choice === "light" || choice === "dark" || choice === "system") return choice
    } catch {
      /* Storage may be disabled. */
    }
  })
  const value = override ?? data?.appearance ?? "system"
  const [dark, setDark] = useState(() => matchMedia("(prefers-color-scheme: dark)").matches)
  useLayoutEffect(() => {
    const media = matchMedia("(prefers-color-scheme: dark)")
    const update = () => setDark(media.matches)
    update()
    media.addEventListener("change", update)
    return () => media.removeEventListener("change", update)
  }, [])
  return {
    override,
    shown: value === "system" ? (dark ? ("dark" as const) : ("light" as const)) : value,
    change: (choice: Appearance | "workspace") => {
      setOverride(choice === "workspace" ? undefined : choice)
      try {
        if (choice === "workspace") sessionStorage.removeItem(key)
        else sessionStorage.setItem(key, choice)
      } catch {
        /* The in-memory choice still applies. */
      }
    },
  }
}

// Do not accept a pre-suspension response as evidence for the returning editor.
// Background refreshes in an uninterrupted tab stay non-blocking.
export function useWorkspaceReturn(protectedView: boolean, compact: boolean) {
  const client = useQueryClient()
  const [state, setState] = useState<"ready" | "checking" | Error>("ready")
  const epoch = useRef(0)
  const pending = useRef(false)
  const away = useRef(false)
  const check = useCallback(() => {
    if (pending.current || document.hidden) return
    const generation = epoch.current
    pending.current = true
    away.current = false
    setState("checking")
    const read =
      compact && !protectedView
        ? client.fetchQuery({ ...preferencesQuery, staleTime: 0 })
        : readBack(client)
    void read.then(
      () => finish("ready"),
      () => finish(new Error("Workspace access could not be verified. Your review is hidden."))
    )
    function finish(next: typeof state) {
      if (epoch.current !== generation) return
      pending.current = false
      setState(next)
    }
  }, [client, compact, protectedView])
  useLayoutEffect(() => {
    function suspend() {
      if (away.current) return
      away.current = true
      ++epoch.current
      pending.current = false
      setState("checking")
      void client.cancelQueries({ queryKey: workspaceQuery.queryKey })
    }
    function visibility() {
      if (document.hidden) suspend()
      else if (away.current) check()
    }
    function restore(event: PageTransitionEvent) {
      if (event.persisted && !pending.current) check()
    }
    function reconnect() {
      if (protectedView) check()
    }
    window.addEventListener("pagehide", suspend)
    window.addEventListener("pageshow", restore)
    window.addEventListener("visibilitychange", visibility, true)
    window.addEventListener("online", reconnect, true)
    return () => {
      window.removeEventListener("pagehide", suspend)
      window.removeEventListener("pageshow", restore)
      window.removeEventListener("visibilitychange", visibility, true)
      window.removeEventListener("online", reconnect, true)
    }
  }, [client, protectedView, check])
  return { state, check }
}
