import { lazy, Suspense, useState, useRef, useLayoutEffect } from "react"
import { Compass, DraftingCompass, BookMarked, Activity, Menu } from "lucide-react"
import { PrimaryNavigation, navigationItem } from "@/workspace/navigation"
import { Workspace } from "@/workspace/shell"
import { ReadFailure } from "@/components/controls"
import { Skeleton } from "@/components/ui/skeleton"
import { usePreferences, tabAppearance } from "@/platform/preferences/settings"
import { useLocation } from "@/platform/navigation/location"
import { Discovery, type Target } from "@/features/discovery"
import { Sheet, SheetContent, SheetTitle, SheetTrigger } from "@/components/ui/sheet"
import { Button } from "@/components/ui/button"
const Independent = lazy(() => import("@/features/independent"))
const destinations = [
  { id: "discovery", label: "Discovery", Icon: Compass },
  { id: "library", label: "Library", Icon: BookMarked },
  { id: "builder", label: "Builder", Icon: DraftingCompass },
  { id: "independent", label: "Independent", Icon: Activity },
] as const
type Destination = (typeof destinations)[number]["id"]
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
  const independent = params.get("tool") === "independent"
  const discovering = !building && !library && !independent
  const [menu, setMenu] = useState(false)
  const [targets, setTargets] = useState<Record<string, string>>({})
  const visit = entry.state?.visit
  const run = independent && visit ? targets[visit] : undefined
  const [restore, setRestore] = useState<{ origin: Destination; id: string }>()
  const [visited, setVisited] = useState({ library, building })
  const [requests, setRequests] = useState<Record<string, Target>>({})
  const intentId = entry.state?.research
  const target = intentId && Object.hasOwn(requests, intentId) ? requests[intentId] : undefined
  const route: Destination = independent
    ? "independent"
    : building
      ? "builder"
      : library
        ? "library"
        : "discovery"
  const view = run ?? route
  useLayoutEffect(() => {
    document.title = (destinations.find((d) => d.id === route)?.label ?? "Workspace") + " · PolySia"
  }, [route])
  const previous = useRef(view)
  const scroll = useRef(new Map<string, number>())
  useLayoutEffect(() => {
    if (previous.current === view) return
    previous.current = view
    const anchor =
      restore && route === restore.origin && !run ? document.getElementById(restore.id) : null
    if (!anchor) document.getElementById("workspace")?.focus({ preventScroll: true })
    window.scrollTo(0, scroll.current.get(view) ?? 0)
    if (anchor) {
      anchor.focus({ preventScroll: true })
      anchor.scrollIntoView({ block: "nearest" })
    }
  }, [view, route, run, restore])
  useLayoutEffect(() => {
    const remember = () => scroll.current.set(view, window.scrollY)
    window.addEventListener("scroll", remember)
    return () => window.removeEventListener("scroll", remember)
  }, [view])
  function openRun(id: string) {
    const token = crypto.randomUUID()
    setRestore({ origin: route, id: (building ? "linked-" : "row-") + id })
    setTargets((old) => Object.fromEntries([...Object.entries(old).slice(-31), [token, id]]))
    params.set("tool", "independent")
    push("?" + params.toString(), { ...entry.state, visit: token, backTo: route })
  }
  function navigate(tool: Destination, intent?: Target) {
    setMenu(false)
    setRestore(undefined)
    if (tool === "independent" && run) {
      push("?" + params.toString(), { ...entry.state, visit: undefined, backTo: route })
      return
    }
    if (route === tool) return
    if (tool === "discovery" && entry.state?.backTo === "discovery") {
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
    push("?" + params.toString(), { ...entry.state, visit: undefined, research, backTo: route })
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
  const links = destinations.map(({ id, label, Icon }) => (
    <button
      key={id}
      className={navigationItem}
      aria-label={id === "library" ? "Research library" : label}
      aria-current={route === id ? "page" : undefined}
      onClick={() => navigate(id)}
    >
      <Icon aria-hidden />
      <span>{label}</span>
    </button>
  ))
  return (
    <PrimaryNavigation
      value={
        <>
          <div className="contents max-[1100px]:hidden">{links}</div>
          <div className="hidden max-[1100px]:contents">
            <Sheet open={menu} onOpenChange={setMenu}>
              <SheetTrigger
                render={
                  <Button
                    variant="ghost"
                    aria-label={
                      "Workspace menu · " + destinations.find((d) => d.id === route)?.label
                    }
                  />
                }
              >
                <Menu aria-hidden />
                {destinations.find((d) => d.id === route)?.label}
              </SheetTrigger>
              <SheetContent side="left" className="w-72 max-w-full">
                <SheetTitle>Workspace</SheetTitle>
                <nav className="grid gap-2 justify-items-start" aria-label="Workspace">
                  {links}
                </nav>
              </SheetContent>
            </Sheet>
          </div>
        </>
      }
    >
      <Workspace home={returnToDiscovery}>
        {independent && (
          <Suspense fallback={<Opening />}>
            <Independent
              id={run}
              open={openRun}
              fromBuilder={entry.state?.backTo === "builder"}
              back={back}
            />
          </Suspense>
        )}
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
              openRun={openRun}
              picks={target}
              returnToDiscovery={returnToDiscovery}
            />
          </Suspense>
        )}
      </Workspace>
    </PrimaryNavigation>
  )
}
