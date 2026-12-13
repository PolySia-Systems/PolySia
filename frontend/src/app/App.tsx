import { lazy, Suspense, useState, useRef, useLayoutEffect } from "react"
import { Compass, DraftingCompass } from "lucide-react"
import { PrimaryNavigation, navigationItem } from "@/workspace/navigation"
import { Workspace } from "@/workspace/shell"
import { ReadFailure } from "@/components/controls"
import { Skeleton } from "@/components/ui/skeleton"
import { usePreferences, tabAppearance } from "@/platform/preferences/settings"
import { useLocation } from "@/platform/navigation/location"
import { Discovery } from "@/features/discovery"
const Builder = lazy(() => import("@/features/builder"))

function Opening() {
  const loading = (
    <div role="status">
      <p className="mb-4 text-muted-foreground">Opening workspace…</p>
      <Skeleton className="h-10 max-w-60 mb-6" />
      <Skeleton className="h-80" />
    </div>
  )
  return tabAppearance() ? <Workspace>{loading}</Workspace> : <main className="p-8">{loading}</main>
}
export function App() {
  const settings = usePreferences()
  const { entry, push, back } = useLocation()
  const params = new URLSearchParams(entry.search)
  const building = params.get("tool") === "builder"
  const [picks, setPicks] = useState<string[]>([])
  const [visited, setVisited] = useState(building)
  const wasBuilding = useRef(building)
  const origin = useRef(0)
  useLayoutEffect(() => {
    if (wasBuilding.current === building) return
    wasBuilding.current = building
    if (building) {
      window.scrollTo(0, 0)
      return
    }
    window.scrollTo(0, origin.current)
    document.getElementById("workspace")?.focus({ preventScroll: true })
  }, [building])
  function open(addresses?: string[]) {
    if (building) return
    setVisited(true)
    if (addresses) setPicks(addresses)
    origin.current = window.scrollY
    params.set("tool", "builder")
    push("?" + params.toString(), { ...entry.state, fromDiscovery: true })
  }
  function returnToDiscovery() {
    if (!building) return
    if (entry.state?.fromDiscovery) {
      back()
      return
    }
    params.delete("tool")
    push("?" + params.toString(), {})
  }
  if (!settings.data)
    return settings.isPending ? (
      <Opening />
    ) : (
      <Workspace>
        <ReadFailure error={settings.error} retry={() => settings.refetch()} />
      </Workspace>
    )
  return (
    <PrimaryNavigation
      value={
        <>
          <button
            className={navigationItem}
            aria-current={!building ? "page" : undefined}
            onClick={returnToDiscovery}
          >
            <Compass /> Discovery
          </button>
          <button
            className={navigationItem}
            aria-current={building ? "page" : undefined}
            onClick={() => open()}
            title="Builder"
            aria-label="Builder"
          >
            <DraftingCompass />
            <span className="@max-[52rem]:sr-only">Builder</span>
          </button>
        </>
      }
    >
      <Discovery
        visible={!building}
        savedPeriod={settings.data.period}
        zone={settings.data.zone}
        build={open}
      />
      {(visited || building) && (
        <Suspense fallback={building ? <Opening /> : null}>
          <Builder active={building} picks={picks} returnToDiscovery={returnToDiscovery} />
        </Suspense>
      )}
    </PrimaryNavigation>
  )
}
