import { applyAppearance } from "./appearance"
import { useLayoutEffect, useState } from "react"
import { useQuery } from "@tanstack/react-query"
import { workspaceQuery, type ResearchWorkspace } from "@/platform/workspace/query"

type Appearance = ResearchWorkspace["preferences"]["appearance"]
function preferences({ period, preferences }: ResearchWorkspace) {
  return { period, appearance: preferences.appearance, zone: preferences.time_zone }
}

export function usePreferences() {
  return useQuery({ ...workspaceQuery, select: preferences })
}

export function tabAppearance() {
  return (document.documentElement.dataset.appearance as Appearance) || undefined
}

export function useTabAppearance(data: ReturnType<typeof usePreferences>["data"]) {
  const [shown, show] = useState(
    document.documentElement.classList.contains("dark") ? ("dark" as const) : ("light" as const)
  )
  const [override, setOverride] = useState(tabAppearance)
  const value =
    override ??
    data?.appearance ??
    (document.documentElement.dataset.workspaceAppearance as Appearance | undefined) ??
    "system"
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
    override,
    shown,
    change: (mode: Appearance) => {
      applyAppearance(mode, true)
      setOverride(mode)
    },
  }
}
