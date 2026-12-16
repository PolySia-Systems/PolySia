import { Alert } from "@/components/ui/alert"
import { Component, type ReactNode, lazy, Suspense, useState, useRef, useLayoutEffect } from "react"
import { useVisits } from "./visits"
import { destinations, type Destination } from "./destinations"
import { Navigation } from "@/workspace/navigation"
import { Workspace } from "@/workspace/shell"
import { ReadFailure } from "@/components/controls"
import { Skeleton } from "@/components/ui/skeleton"
import { usePreferences, useTabAppearance } from "@/platform/preferences/settings"
import { useLocation } from "@/platform/navigation/location"
import { Discovery } from "@/features/discovery"
import type { Target } from "@/domain/target"
class Surface extends Component<{ children: ReactNode; active: boolean }, { failed: boolean }> {
  state = { failed: false }
  static getDerivedStateFromError() {
    return { failed: true }
  }
  render() {
    return this.state.failed ? (
      this.props.active && (
        <Alert>
          This view could not open. Other sections are available. Check the connection and protect
          unfinished edits before refreshing.
        </Alert>
      )
    ) : (
      <div hidden={!this.props.active} inert={!this.props.active}>
        <Suspense fallback={<Opening />}>{this.props.children}</Suspense>
      </div>
    )
  }
}
const Wallets = lazy(() => import("@/features/wallets"))
const Settings = lazy(() => import("@/features/settings"))
const Shared = lazy(() => import("@/features/shared"))
const Operations = lazy(() => import("@/features/operations"))
const Independent = lazy(() => import("@/features/independent"))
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
  const appearance = useTabAppearance(settings.data)
  const { entry, push, back } = useLocation()
  const params = new URLSearchParams(entry.search)
  const route: Destination =
    destinations.find((item) => item.id === params.get("tool"))?.id ?? "discovery"
  const building = route === "builder"
  const library = route === "library"
  const independent = route === "independent"
  const wallets = route === "wallets"
  const preferences = route === "settings"
  const shared = route === "shared"
  const operations = route === "operations"
  const discovering = route === "discovery"
  const key: string = entry.state.visit
  const { current, next, saveDirectory, previousVisit } = useVisits(
    route,
    key,
    !!entry.state.context
  )
  const { run, target } = current
  const origin = destinations.find((d) => d.id === previousVisit?.route && d.id !== route)?.label
  const [visited, setVisited] = useState({
    library,
    building,
    shared,
    preferences,
    wallets,
    operations,
    independent,
  })
  useLayoutEffect(() => {
    document.title = (destinations.find((d) => d.id === route)?.label ?? "Workspace") + " · PolySia"
  }, [route])
  const previous = useRef(route)
  useLayoutEffect(() => {
    if (previous.current !== route && !current.anchor && !building)
      document.getElementById("workspace")?.focus({ preventScroll: true })
    previous.current = route
  }, [route, current, building])
  function openAccount(id: string, destination: "shared" | "independent") {
    setVisited((v) => ({ ...v, [destination]: true }))
    const visit = next(destination, target, id, (building ? "linked-" : "row-") + id)
    params.set("tool", destination)
    push("?" + params.toString(), { ...entry.state, visit, context: true, backTo: route })
  }
  const openRun = (id: string) => openAccount(id, "independent")
  const openShared = (id: string) => openAccount(id, "shared")
  function navigate(tool: Destination, intent?: Target) {
    if (tool === route && run) {
      push("?" + params.toString(), {
        ...entry.state,
        visit: next(tool, target),
        context: true,
        backTo: route,
      })
      return
    }
    if (route === tool) return
    setVisited((old) => ({
      independent: old.independent || tool === "independent",
      operations: old.operations || tool === "operations",
      wallets: old.wallets || tool === "wallets",
      preferences: old.preferences || tool === "settings",
      shared: old.shared || tool === "shared",
      building: old.building || tool === "builder",
      library: old.library || tool === "library",
    }))
    const trigger = document.activeElement
    const anchor =
      discovering && intent?.origin === "Comparison"
        ? "comparison-budget"
        : intent && trigger instanceof HTMLElement
          ? trigger.id
          : undefined
    const visit = next(tool, intent ?? target, undefined, anchor)
    if (tool === "discovery") params.delete("tool")
    else params.set("tool", tool)
    push("?" + params.toString(), { ...entry.state, visit, context: true, backTo: route })
  }
  const open = (intent?: Target) => navigate("builder", intent)
  if (
    settings.isPending &&
    discovering &&
    !settings.data &&
    !document.documentElement.dataset.appearance
  )
    return (
      <main className="p-8">
        <Opening />
      </main>
    )
  return (
    <Workspace
      navigation={
        <Navigation theme={appearance} route={route} items={destinations} navigate={navigate} />
      }
    >
      {current.expired && !building && (
        <p role="status">Earlier visit unavailable. Choose a record again. No action was sent.</p>
      )}
      {(visited.operations || operations) && (
        <Surface active={operations}>
          <Operations active={operations} openRun={openRun} openShared={openShared} />
        </Surface>
      )}
      {!settings.data &&
        !operations &&
        !independent &&
        (settings.isPending ? (
          <Opening />
        ) : (
          <ReadFailure error={settings.error} retry={() => settings.refetch()} />
        ))}
      {(visited.shared || shared) && (
        <Surface active={shared}>
          <Shared
            visit={key}
            directory={current.directory}
            remember={saveDirectory}
            resume={() => navigate("shared")}
            active={shared}
            id={shared ? run : undefined}
            open={openShared}
            back={back}
            origin={origin}
          />
        </Surface>
      )}
      {(visited.independent || independent) && (
        <Surface active={independent}>
          <Independent
            directory={current.directory}
            remember={saveDirectory}
            visit={key}
            active={independent}
            id={independent ? run : undefined}
            open={openRun}
            origin={origin}
            back={back}
          />
        </Surface>
      )}
      {settings.data && (
        <>
          {(visited.wallets || wallets) && (
            <Surface active={wallets}>
              <Wallets active={wallets} resume={() => navigate("wallets")} build={open} />
            </Surface>
          )}
          {(visited.preferences || preferences) && (
            <Surface active={preferences}>
              <Settings
                theme={appearance}
                inspect={navigate}
                active={preferences}
                resume={() => navigate("settings")}
              />
            </Surface>
          )}
          <Surface active={discovering}>
            <Discovery
              startBudget={() => navigate("builder")}
              startWallet={() => navigate("wallets")}
              resume={() => navigate("discovery")}
              restoreComparison={current.anchor === "comparison-budget"}
              visible={discovering}
              savedPeriod={settings.data.period}
              zone={settings.data.zone}
              build={open}
            />
          </Surface>
          {(visited.library || library) && (
            <Surface active={library}>
              <Library
                resume={() => navigate("library")}
                active={library}
                zone={settings.data.zone}
                build={open}
              />
            </Surface>
          )}
          {(visited.building || building) && (
            <Surface active={building}>
              <Builder
                resume={() => navigate("builder")}
                unavailable={!!current.expired}
                active={building}
                openRun={openRun}
                picks={target}
                returnLabel={
                  origin
                    ? previousVisit?.anchor === "comparison-budget"
                      ? "Back to comparison"
                      : "Back to " + origin
                    : "Open Discovery"
                }
                onReturn={origin ? back : () => navigate("discovery")}
              />
            </Surface>
          )}
        </>
      )}
    </Workspace>
  )
}
