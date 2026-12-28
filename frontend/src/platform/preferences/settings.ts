import { applyAppearance } from "./appearance"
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
  const narrow = useQuery({ ...preferencesQuery, enabled: compact })
  const current =
    narrow.data && (!full.data || narrow.data.revision > full.data.revision)
      ? narrow.data
      : full.data
  const result = compact ? narrow : full
  return { ...result, data: current && displayPreferences(current) }
}

function tabAppearance(): Appearance | undefined {
  return (document.documentElement.dataset.appearance as Appearance) || undefined
}

export function useTabAppearance(data: ReturnType<typeof usePreferences>["data"]) {
  const [shown, show] = useState(
    document.documentElement.classList.contains("dark") ? ("dark" as const) : ("light" as const)
  )
  const [override, setOverride] = useState(tabAppearance)
  const workspace =
    data?.appearance ??
    (document.documentElement.dataset.workspaceAppearance as Appearance | undefined) ??
    "system"
  const value = override ?? workspace
  useLayoutEffect(() => {
    const media = matchMedia("(prefers-color-scheme: dark)")
    const update = () => {
      applyAppearance(value)
      show(document.documentElement.classList.contains("dark") ? "dark" : "light")
    }
    update()
    if (value === "system") {
      media.addEventListener("change", update)
      return () => media.removeEventListener("change", update)
    }
  }, [value])
  return {
    override,
    shown,
    change: (mode: Appearance | "workspace") => {
      applyAppearance(mode, true)
      if (mode === "workspace")
        applyAppearance(
          data?.appearance ?? document.documentElement.dataset.workspaceAppearance ?? "system"
        )
      setOverride(mode === "workspace" ? undefined : mode)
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
