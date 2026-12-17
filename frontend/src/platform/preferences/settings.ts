import { applyAppearance } from "./appearance"
import { useLayoutEffect, useState } from "react"
import { useQuery } from "@tanstack/react-query"
import {
  displayPreferences,
  workspaceQuery,
  type ResearchWorkspace,
} from "@/platform/workspace/query"

type Appearance = ResearchWorkspace["preferences"]["appearance"]
export function usePreferences() {
  return useQuery({ ...workspaceQuery, select: displayPreferences })
}

export function tabAppearance(): Appearance | undefined {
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
    value,
    workspace,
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
