import { lazy, Suspense, useState, useRef, useLayoutEffect } from "react"
import { Compass, DraftingCompass, BookMarked } from "lucide-react"
import { PrimaryNavigation, navigationItem } from "@/workspace/navigation"
import { Workspace } from "@/workspace/shell"
import { ReadFailure } from "@/components/controls"
import { Skeleton } from "@/components/ui/skeleton"
import { usePreferences, tabAppearance } from "@/platform/preferences/settings"
import { useLocation } from "@/platform/navigation/location"
import { Discovery, type Target } from "@/features/discovery"
const Builder = lazy(() => import("@/features/builder"))
const Library = lazy(() => import("@/features/library"))

function Opening() {
  const loading = (
    <div role="status">
      <p className="mb-4 text-muted-foreground">Opening workspace…</p>
      <Skeleton className="h-10 max-w-60 mb-6" />
      <Skeleton className="h-80" />
    </div>
  )
  return loading
}
export function App() {
  const settings = usePreferences()
  const { entry, push, back } = useLocation()
  const params = new URLSearchParams(entry.search)
  const building = params.get("tool") === "builder"
  const library = params.get("tool") === "library"
  const discovering = !building && !library
  const [visited, setVisited] = useState({ library, building })
  const [requests, setRequests] = useState<Record<string, Target>>({})
  const intentId = entry.state?.research
  const target = intentId && Object.hasOwn(requests, intentId) ? requests[intentId] : undefined
  const route = building ? "builder" : library ? "library" : "discovery"
  const previous = useRef(route)
  const scroll = useRef(new Map<string, number>())
  useLayoutEffect(() => {
    if (previous.current === route) return
    previous.current = route
    document.getElementById("workspace")?.focus({ preventScroll: true })
    window.scrollTo(0, scroll.current.get(route) ?? 0)
  }, [route])
  useLayoutEffect(() => {
    const remember = () => scroll.current.set(route, window.scrollY)
    window.addEventListener("scroll", remember)
    return () => window.removeEventListener("scroll", remember)
  }, [route])
  function navigate(tool: "library" | "builder" | "discovery", intent?: Target) {
    if (route === tool) return
    if (tool === "discovery" && entry.state?.fromDiscovery) {
      back()
      return
    }
    setVisited((old) => ({
      building: old.building || tool === "builder",
      library: old.library || tool === "library",
    }))
    let research = intentId
    if (intent) {
      research = crypto.randomUUID()
      setRequests((old) => ({ ...old, [research]: intent }))
      scroll.current.delete("builder")
    }
    if (tool === "discovery") params.delete("tool")
    else params.set("tool", tool)
    push("?" + params.toString(), { ...entry.state, research, fromDiscovery: discovering })
  }
  const open = (intent?: Target) => navigate("builder", intent)
  const returnToDiscovery = () => navigate("discovery")
  if (!settings.data)
    return settings.isPending ? (
      tabAppearance() ? (
        <Workspace>
          <Opening />
        </Workspace>
      ) : (
        <main className="p-8">
          <Opening />
        </main>
      )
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
            aria-current={discovering ? "page" : undefined}
            onClick={returnToDiscovery}
          >
            <Compass /> <span className="@max-[52rem]:sr-only">Discovery</span>
          </button>
          <button
            className={navigationItem}
            title="Research library and defaults"
            aria-label="Research library"
            aria-current={library ? "page" : undefined}
            onClick={() => navigate("library")}
          >
            <BookMarked />
            <span className="@max-[52rem]:sr-only">Library</span>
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
      <Workspace>
        <Discovery
          visible={discovering}
          savedPeriod={settings.data.period}
          zone={settings.data.zone}
          build={open}
        />
        {(visited.library || library) && (
          <Suspense fallback={library ? <Opening /> : null}>
            <Library
              resume={() => navigate("library")}
              active={library}
              zone={settings.data.zone}
              build={open}
            />
          </Suspense>
        )}
        {(visited.building || building) && (
          <Suspense fallback={building ? <Opening /> : null}>
            <Builder
              unavailable={!!intentId && !target}
              active={building}
              picks={target}
              returnToDiscovery={returnToDiscovery}
            />
          </Suspense>
        )}
      </Workspace>
    </PrimaryNavigation>
  )
}
