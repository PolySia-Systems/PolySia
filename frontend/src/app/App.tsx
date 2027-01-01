import { SystemHost } from "@/features/operations/host"
import { Density } from "@/features/settings/density"
import { Alert } from "@/components/ui/alert"
import { Component, type ReactNode, lazy, Suspense, useState, useRef, useLayoutEffect } from "react"
import { useVisits } from "./visits"
import { destinations, destinationUrl, home, type Destination } from "./destinations"
import { Navigation, destinationLink } from "@/workspace/navigation"
import { Overview } from "@/workspace/overview"
import { useStarredTraders } from "@/workspace/page-tools"
import { ResearchShortcuts } from "@/workspace/research"
import { Watchlist } from "@/features/discovery/watchlist"
import { Workspace } from "@/workspace/shell"
import { ReadFailure } from "@/components/controls"
import { Skeleton } from "@/components/ui/skeleton"
import {
  usePreferences,
  useTabAppearance,
  useWorkspaceReturn,
} from "@/platform/preferences/settings"
import { useLocation } from "@/platform/navigation/location"
import { useComparisonLibrary } from "./comparison-library"
import { Discovery } from "@/features/discovery"
import type { Target } from "@/domain/target"
class Surface extends Component<
  { children: ReactNode; active: boolean; rememberEditor?: (field: HTMLElement) => void },
  { failed: boolean }
> {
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
      <div
        hidden={!this.props.active}
        inert={!this.props.active}
        onFocusCapture={
          this.props.rememberEditor &&
          ((event) => {
            if (event.currentTarget.contains(event.target))
              this.props.rememberEditor?.(event.target)
          })
        }
      >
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
export function App({ signedIn = false }: { signedIn?: boolean } = {}) {
  const collection = useComparisonLibrary()
  const marks = useStarredTraders()
  const [watching, setWatching] = useState(false)
  const [profile, showProfile] = useState<string>()
  const shortcuts = {
    marks,
    watch: () => setWatching(true),
    inspect: (address: string) => {
      setWatching(false)
      showProfile(address)
      if (!discovering) navigate(home)
    },
  }
  const { entry, push, back } = useLocation()
  const params = new URLSearchParams(entry.search)
  const route: Destination = destinations.find((item) => item.id === params.get("tool"))?.id ?? home
  const active = {
    library: route === "library",
    builder: route === "builder",
    shared: route === "shared",
    settings: route === "settings",
    wallets: route === "wallets",
    operations: route === "operations",
    independent: route === "independent",
    discovery: route === home,
  } satisfies Record<Destination, boolean>
  const {
    library,
    builder: building,
    shared,
    settings: preferences,
    wallets,
    operations,
    independent,
    discovery: discovering,
  } = active
  const compact = signedIn && (preferences || operations || independent || shared)
  const settings = usePreferences(compact)
  const appearance = useTabAppearance(settings.data)
  const key: string = entry.state.visit
  const {
    current,
    restoreReview,
    next,
    saveDirectory,
    previousVisit,
    rememberEditor,
    reviewStanding,
  } = useVisits(route, key, !!entry.state.context, signedIn)
  const { run, target } = current
  const origin = destinations.find((d) => d.id === previousVisit?.route && d.id !== route)?.label
  const [visited, setVisited] = useState(active)
  const [tradingWallet, chooseWallet] = useState<string | null>("")
  function inspectAccount(wallet: string, anchor: string) {
    chooseWallet(wallet)
    navigate("wallets", undefined, anchor)
  }
  // A review can outlive its destination. Back may reopen it during a reconnect.
  const restoring = useWorkspaceReturn(visited.builder || visited.wallets, compact)
  const shield = restoring.state !== "ready"
  const accountVisible = wallets && restoring.state !== "checking"
  const researchReady = !!settings.data && !settings.isError && !shield
  if (!discovering && profile) showProfile(undefined)
  if (!visited[route]) setVisited({ ...visited, [route]: true })
  useLayoutEffect(() => {
    document.title = (destinations.find((d) => d.id === route)?.label ?? "Workspace") + " · PolySia"
  }, [route])
  const previous = useRef(route)
  useLayoutEffect(() => {
    if (previous.current !== route && !current.anchor && !building) {
      // A returning view may already have focused its own verified recovery
      // action or heading during this commit. Main is only the fallback.
      const workspace = document.getElementById("workspace")
      const focused = document.activeElement
      if (!workspace?.contains(focused) || !focused?.getClientRects().length)
        workspace?.focus({ preventScroll: true })
    }
    previous.current = route
  }, [route, current, building])
  function openAccount(id: string, destination: "shared" | "independent") {
    const visit = next(destination, target, id, (building ? "linked-" : "row-") + id)
    push(destinationUrl(destination, entry.search), {
      ...entry.state,
      visit,
      context: true,
      backTo: route,
    })
  }
  const openRun = (id: string) => openAccount(id, "independent")
  const openShared = (id: string) => openAccount(id, "shared")
  function compareFromTool(search = entry.search) {
    const visit = next(home, target)
    push(destinationUrl(home, search), {
      ...entry.state,
      visit,
      context: true,
      backTo: route,
      comparisonVisit: visit,
      comparisonDismissed: false,
    })
  }
  function navigate(tool: Destination, intent?: Target, originId?: string) {
    if (tool === route && run) {
      push("?" + params.toString(), {
        ...entry.state,
        visit: next(tool, target),
        context: true,
        backTo: route,
      })
      return
    }
    if (route === tool && !(tool === "wallets" && originId === "connect-account")) return
    const trigger = document.activeElement
    const anchor =
      discovering && intent?.origin === "Comparison"
        ? "comparison-budget"
        : discovering && intent?.origin === "Buyer research"
          ? "buyer-budget"
          : (intent?.market?.anchor ??
            ((intent || operations) && trigger instanceof HTMLElement ? trigger.id : undefined))
    const visit = next(tool, intent ?? target, undefined, originId ?? anchor)
    const destination = new URLSearchParams(entry.search)
    destination.delete("section")
    if (tool === "operations" && originId === "review-operations")
      destination.set("section", "controls")
    push(destinationUrl(tool, destination.toString()), {
      ...entry.state,
      visit,
      context: true,
      backTo: route,
    })
  }
  function link(tool: Destination, id = "review-" + tool) {
    const section = tool === "operations" && id === "review-operations" ? "&section=controls" : ""
    return destinationLink(destinationUrl(tool) + section, id, () => navigate(tool, undefined, id))
  }
  function simulationLinks(directory: "shared" | "independent") {
    return {
      back,
      origin,
      builder: shield ? undefined : link("builder", directory + "-create"),
    }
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
  const hasTools = (discovering || library) && !shield
  return (
    <Workspace
      appearance={appearance}
      hasTools={hasTools}
      hideNotices={shield}
      tableSpacing={settings.data?.tableSpacing}
      navigation={
        <Navigation
          density={signedIn && !!settings.data && !shield && <Density />}
          connectAccount={
            signedIn && !shield
              ? () => {
                  chooseWallet(null)
                  navigate("wallets", undefined, "connect-account")
                }
              : undefined
          }
          systemHost={signedIn && <SystemHost />}
          hasTools={hasTools}
          tabSettings={preferences && !shield}
          route={route}
          items={destinations}
          href={destinationUrl}
          home={home}
          navigate={navigate}
        />
      }
    >
      {researchReady && (
        <>
          {!discovering && <ResearchShortcuts {...shortcuts} compare={() => compareFromTool()} />}
          <Watchlist
            marks={marks}
            open={watching}
            library={() => {
              setWatching(false)
              if (!library) navigate("library")
            }}
            change={setWatching}
            inspect={shortcuts.inspect}
          />
        </>
      )}
      {shield &&
        !independent &&
        !operations &&
        !accountVisible &&
        !shared &&
        (restoring.state instanceof Error ? (
          <ReadFailure error={restoring.state} retry={restoring.check} />
        ) : (
          <p role="status">Checking workspace access and saved revisions…</p>
        ))}
      {signedIn && !shield && (
        <Overview
          visible={discovering}
          selected={tradingWallet}
          select={chooseWallet}
          open={inspectAccount}
          accounts={(intent) =>
            link("wallets", intent ? "obligation-" + intent : "overview-account")
          }
          operations={link("operations", "overview-operations")}
        />
      )}
      {settings.data?.unsupportedZone && !shield && (
        <Alert>
          Showing times in UTC. This browser cannot display {settings.data.unsupportedZone}. Choose
          another zone in Settings. Your saved zone is unchanged.
        </Alert>
      )}
      {current.expired && !building && (
        <p role="status">Earlier visit unavailable. Choose a record again. No action was sent.</p>
      )}
      {(visited.operations || operations) && (
        <Surface active={operations}>
          <Operations
            controlsVisit={operations && params.get("section") === "controls" ? key : undefined}
            reduced={settings.data?.refresh === "reduced"}
            installed={signedIn}
            active={operations}
            openRun={openRun}
            openShared={openShared}
            wallets={link("wallets", "account-controls")}
          />
        </Surface>
      )}
      {!settings.data &&
        !operations &&
        !independent &&
        !wallets &&
        (settings.isPending ? (
          <Opening />
        ) : (
          <ReadFailure
            error={settings.error ?? new Error("Check saved settings.")}
            retry={() => settings.refetch()}
          />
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
            {...simulationLinks("shared")}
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
            {...simulationLinks("independent")}
          />
        </Surface>
      )}
      {(visited.wallets || wallets) && (
        <Surface active={accountVisible}>
          <Wallets
            active={accountVisible}
            accountEntry={
              previousVisit?.anchor === "connect-account" ||
              previousVisit?.anchor === "connect-funding-account"
            }
            tradingWallet={tradingWallet}
            chooseWallet={chooseWallet}
            priorityIntent={
              previousVisit?.anchor?.startsWith("obligation-")
                ? previousVisit.anchor.slice("obligation-".length)
                : undefined
            }
            reviewWallet={
              !!previousVisit?.anchor?.startsWith("inspect-account-") ||
              previousVisit?.anchor === "overview-account" ||
              previousVisit?.anchor === "account-controls"
            }
            resume={() => navigate("wallets")}
            build={researchReady ? open : undefined}
            visit={key}
            anchor={current.anchor}
            directory={current.directory}
            remember={saveDirectory}
          />
        </Surface>
      )}
      {accountVisible && !researchReady && !settings.isPending && (
        <div className="mt-4">
          <p>Research is unavailable. Account access is checked separately.</p>
          <ReadFailure
            error={
              restoring.state instanceof Error
                ? restoring.state
                : (settings.error ?? new Error("Check saved research again."))
            }
            retry={shield ? restoring.check : () => settings.refetch()}
          />
        </div>
      )}
      {settings.data && (
        <>
          {(visited.settings || preferences) && (
            <Surface active={preferences && (!shield || restoring.state instanceof Error)}>
              <Settings
                theme={appearance}
                inspect={link}
                active={preferences && (!shield || restoring.state instanceof Error)}
                resume={() => navigate("settings")}
              />
            </Surface>
          )}
          {(visited.discovery || discovering) && (
            <Surface active={discovering && !shield}>
              <Discovery
                saveComparison={collection.save}
                openLibrary={() => navigate("library")}
                resumePublished={signedIn}
                shortcuts={shortcuts}
                requestedProfile={profile}
                consumed={() => showProfile(undefined)}
                startBudget={() => navigate("builder")}
                startWallet={() => navigate("wallets")}
                resume={() => navigate(home)}
                restoreComparison={
                  entry.state.comparisonVisit === key || current.anchor?.startsWith("comparison-")
                }
                restoreInspection={current.anchor}
                restoreReview={restoreReview}
                visible={discovering && !shield}
                savedPeriod={settings.data.period}
                zone={settings.data.zone}
                build={open}
              />
            </Surface>
          )}
          {(visited.library || library) && (
            <Surface active={library && !shield}>
              <Library
                comparisons={{
                  items: collection.groups.map((group) => ({
                    key: group.key,
                    title: group.title,
                    detail: group.detail,
                    open: () => {
                      group.restore()
                      compareFromTool(group.url)
                    },
                    remove: () => collection.remove(group.key),
                  })),
                  selected: collection.showGroups,
                  select: collection.show,
                  notice: collection.notice,
                }}
                watch={shortcuts.watch}
                discovery={link(home, "find-trader")}
                resume={() => navigate("library")}
                active={library && !shield}
                zone={settings.data.zone}
                build={open}
              />
            </Surface>
          )}
          {(visited.builder || building) && (
            <Surface
              active={building && !shield}
              rememberEditor={building && !shield ? rememberEditor : undefined}
            >
              <Builder
                reviewAccount={inspectAccount}
                zone={settings.data.zone}
                resume={() => navigate("builder")}
                unavailable={!!current.expired}
                active={building && !shield}
                openRun={openRun}
                picks={target}
                returnLabel={
                  origin
                    ? previousVisit?.anchor?.startsWith("comparison-")
                      ? "Back to comparison"
                      : "Back to " + origin
                    : "Open Discovery"
                }
                discover={(address?: string) => {
                  if (previousVisit?.route !== home) return navigate(home)
                  if (address) reviewStanding(address)
                  back()
                }}
                onReturn={origin ? back : () => navigate(home)}
              />
            </Surface>
          )}
        </>
      )}
    </Workspace>
  )
}
