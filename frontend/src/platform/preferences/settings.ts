import { applyAppearance } from "./appearance"
import { useLayoutEffect, useState } from "react"
import { useQuery } from "@tanstack/react-query"
import { isWorkspace, type ResearchWorkspace } from "@/generated/contracts.cjs"
import { read, ReadError } from "@/platform/transport/read"

type Appearance = ResearchWorkspace["preferences"]["appearance"]
export const modes = { system: "System", light: "Light", dark: "Dark" } satisfies Record<
  Appearance,
  string
>
async function preferences(signal: AbortSignal) {
  const { period, preferences } = await read("/api/workspace", isWorkspace, signal)
  try {
    new Intl.DateTimeFormat("en", { timeZone: preferences.time_zone })
  } catch {
    throw new ReadError("The saved time zone is unavailable in this browser.")
  }
  return { period, appearance: preferences.appearance, zone: preferences.time_zone }
}

export function usePreferences() {
  return useQuery({
    queryKey: ["workspace", "preferences"],
    queryFn: ({ signal }) => preferences(signal),
    staleTime: Infinity,
    retryOnMount: false,
  })
}

export function tabAppearance() {
  return (document.documentElement.dataset.appearance as Appearance) || undefined
}

export function useAppearance() {
  const { data } = usePreferences()
  const [override, setOverride] = useState(tabAppearance)
  const value = override ?? data?.appearance ?? "system"
  useLayoutEffect(() => {
    const media = matchMedia("(prefers-color-scheme: dark)")
    const update = () => applyAppearance(value)
    update()
    if (value === "system") {
      media.addEventListener("change", update)
      return () => media.removeEventListener("change", update)
    }
  }, [value])
  return {
    value,
    change: (mode: Appearance) => {
      applyAppearance(mode, true)
      setOverride(mode)
    },
  }
}
