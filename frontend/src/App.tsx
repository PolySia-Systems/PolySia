import {
  lazy,
  Suspense,
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  useSyncExternalStore,
} from "react"
import { useQuery } from "@tanstack/react-query"
import {
  ArrowLeft,
  ArrowRight,
  CalendarDays,
  ChartCandlestick,
  ChartColumn,
  ChartNoAxesCombined,
  Info,
  CircleAlert,
  Compass,
  Database,
  GitCompareArrows,
  Layers3,
  Monitor,
  Moon,
  RefreshCw,
  RotateCcw,
  SlidersHorizontal,
  Sun,
  Table2,
} from "lucide-react"
import { Button } from "@/components/ui/button"
import { Card } from "@/components/ui/card"
import {
  Sheet,
  SheetContent,
  SheetTitle,
  SheetDescription,
  SheetHeader,
} from "@/components/ui/sheet"
import { Skeleton } from "@/components/ui/skeleton"
import { ChoiceMenu, Segments } from "@/components/controls"
import { Rankings } from "@/components/rankings"
import { Comparison, EvidenceSheet, TraderDetails } from "@/components/evidence"
import {
  defaultScope,
  fetchBoard,
  markets,
  metrics,
  observationTime,
  periods,
  preferences,
  readScope,
  search,
  topics,
  type Appearance,
  type Market,
  type Metric,
  type Page,
  type Scope,
  type Trader,
} from "@/research"
import lightLogo from "../../brand/lockup-on-light.svg"
import darkLogo from "../../brand/lockup-on-dark.svg"
import lightMark from "../../brand/symbol-on-light.svg"
import darkMark from "../../brand/symbol-on-dark.svg"

const modes = { system: "System", light: "Light", dark: "Dark" }
const signs = { system: <Monitor />, light: <Sun />, dark: <Moon /> }
const families = {
  predictions: <ChartNoAxesCombined />,
  combos: <Layers3 />,
  perps: <ChartCandlestick />,
}
const views = { table: "Rankings", chart: "Chart" }
type View = keyof typeof views
const storageKey = "polysia.appearance"
const RankChart = lazy(() => import("@/components/rank-chart"))
const compact = matchMedia("(max-width: 960px)")
function observeSize(onChange: () => void) {
  compact.addEventListener("change", onChange)
  return () => compact.removeEventListener("change", onChange)
}

function useAppearance(saved: Appearance) {
  const [override, setOverride] = useState<Appearance | undefined>(() => {
    try {
      const mode = sessionStorage.getItem(storageKey)
      if (mode && Object.hasOwn(modes, mode)) return mode as Appearance
    } catch {
      /* Storage is optional for the preview. */
    }
  })
  const value = override ?? saved
  useLayoutEffect(() => {
    const media = matchMedia("(prefers-color-scheme: dark)")
    const update = () =>
      document.documentElement.classList.toggle(
        "dark",
        value === "dark" || (value === "system" && media.matches)
      )
    update()
    media.addEventListener("change", update)
    return () => media.removeEventListener("change", update)
  }, [value])
  return {
    value,
    change: (mode: Appearance) => {
      setOverride(mode)
      try {
        sessionStorage.setItem(storageKey, mode)
      } catch {
        /* In-memory only. */
      }
    },
  }
}

function Logo() {
  return (
    <a className="brand" href="/" aria-label="PolySia discovery">
      <picture className="light-art">
        <source media="(max-width: 760px)" srcSet={lightMark} />
        <img alt="PolySia" src={lightLogo} />
      </picture>
      <picture className="dark-art">
        <source media="(max-width: 760px)" srcSet={darkMark} />
        <img alt="PolySia" src={darkLogo} />
      </picture>
    </a>
  )
}

function Loading() {
  return (
    <div className="board-grid" role="status">
      <span className="sr-only">Loading rankings</span>
      <Card className="loading">
        {Array.from({ length: 9 }, (_, i) => (
          <div key={i}>
            <Skeleton className="size-9 rounded-full" />
            <Skeleton className="h-4 w-1/4" />
            <Skeleton className="ms-auto h-4 w-1/3" />
          </div>
        ))}
      </Card>
      <Skeleton className="h-80" />
    </div>
  )
}

export function App() {
  const settings = useQuery({
    queryKey: ["preferences"],
    queryFn: ({ signal }) => preferences(signal),
    staleTime: Infinity,
  })
  const theme = useAppearance(settings.data?.appearance ?? "system")
  if (settings.isPending)
    return (
      <main className="frame loading-root">
        <Logo />
        <Loading />
      </main>
    )
  if (settings.isError)
    return (
      <main className="frame loading-root">
        <Logo />
        <div role="alert" className="warning">
          {settings.error.message}
          <Button variant="outline" onClick={() => settings.refetch()}>
            Retry
          </Button>
        </div>
      </main>
    )
  return (
    <Discovery
      initial={defaultScope(settings.data.period)}
      zone={settings.data.zone}
      theme={theme}
    />
  )
}

type Picked = { row: Trader; receipt: string }
function Discovery({
  initial,
  zone,
  theme,
}: {
  initial: Scope
  zone: string
  theme: ReturnType<typeof useAppearance>
}) {
  const [page, setPage] = useState(() => readScope(initial.period))
  const [view, setView] = useState<View>("table")
  const narrow = useSyncExternalStore(observeSize, () => compact.matches)
  const [focus, setFocus] = useState<string>(() => history.state?.inspected ?? "")
  const [panel, setPanel] = useState<"trader" | "compare" | null>(null)
  const [open, setOpen] = useState(false)
  const [picks, setPicks] = useState<Picked[]>([])
  const rankStart = useRef<HTMLHeadingElement>(null)
  const { family, period, sort, category } = page
  const scope = search({ family, period, sort, category })
  const query = useQuery({
    queryKey: ["rankings", search(page)],
    queryFn: ({ signal }) => fetchBoard(page, signal),
  })
  const board = query.data
  const inspected = board?.rows.find((r) => r.address === focus)
  const active = inspected ?? board?.rows[0]
  const receipt =
    board &&
    JSON.stringify([
      scope,
      board.source,
      board.provider_at,
      board.observed_at,
      board.definitions.pnl.id,
      board.definitions.volume.id,
    ])
  const available = picks.filter((p) => p.receipt === receipt)
  const selected = available.map((p) => p.row.address)
  const hidden = board ? picks.length - available.length : 0

  useEffect(() => {
    const restore = () => {
      setPage(readScope(initial.period))
      setFocus(history.state?.inspected ?? "")
      setOpen(false)
    }
    window.addEventListener("popstate", restore)
    return () => window.removeEventListener("popstate", restore)
  }, [initial.period])

  function navigate(next: Page, trail: string[] = []) {
    history.pushState({ trail }, "", "/?" + search(next))
    setPage(next)
    setFocus("")
    setOpen(false)
    if (page.cursor || next.cursor) rankStart.current?.focus()
  }

  function adjust(update: Partial<Scope>) {
    navigate({ family, period, sort, category, ...update })
  }
  function market(next: Market) {
    if (family !== next)
      adjust({
        family: next,
        category: next === "perps" ? null : next === "combos" ? "combos" : "overall",
        sort: next === "combos" ? "pnl" : sort,
      })
  }
  const highlight = useCallback((row: Trader) => {
    setFocus(row.address)
    history.replaceState({ ...history.state, inspected: row.address }, "")
  }, [])
  const inspect = useCallback(
    (row: Trader) => {
      highlight(row)
      if (compact.matches) {
        setPanel("trader")
        setOpen(true)
      }
    },
    [highlight]
  )
  const toggle = useCallback(
    (address: string) => {
      if (!board || !receipt) return
      const row = board.rows.find((r) => r.address === address)
      const matches = (p: Picked) => p.receipt === receipt
      setPicks((prev) => {
        if (prev.some((p) => matches(p) && p.row.address === address))
          return prev.filter((p) => !matches(p) || p.row.address !== address)
        if (!row || prev.filter(matches).length >= 3) return prev
        return [...prev.filter(matches), { row, receipt }]
      })
    },
    [board, receipt]
  )
  const sortBy = useCallback(
    (key: Metric) => navigate({ family, period, sort: key, category }),
    [family, period, category, page.cursor]
  )
  const trail: string[] = history.state?.trail ?? []
  const next = board?.next_cursor
  const cycle = !!next && trail.includes(next)
  const changed = scope !== search(initial) || Boolean(page.cursor)
  const isStale = board?.stale || query.isError
  return (
    <>
      <a className="skip" href="#discovery">
        Skip to rankings
      </a>
      <header className="mast">
        <div className="frame mast-inner">
          <Logo />
          <nav aria-label="Research">
            <a aria-current="page" href="#discovery">
              <Compass />
              Discovery
            </a>
            <button
              onClick={() => {
                setPanel("compare")
                setOpen(true)
              }}
              disabled={!active}
            >
              <GitCompareArrows /> Compare <span className="count">{selected.length}</span>
              <span className="sr-only">selected traders</span>
            </button>
          </nav>
          <div className="tools">
            {board && (
              <span className="source-label" title={board.source}>
                <Database />
                {board.source}
              </span>
            )}
            <div className="appearance" title="Appearance for this tab">
              <ChoiceMenu
                label="Appearance for this tab"
                icon={signs[theme.value]}
                options={modes}
                value={theme.value}
                onChange={theme.change}
              />
            </div>
          </div>
        </div>
      </header>
      <main className="frame content" id="discovery">
        <div className="title-line">
          <div>
            <h1 ref={rankStart} tabIndex={-1}>
              Trader discovery
            </h1>
            <div className="seen" role="status">
              {board && (
                <>
                  <span className={isStale ? "status-dot stale" : "status-dot"} />
                  <span>
                    {query.isFetching ? "Refreshing" : isStale ? "Last observed" : "Observed"}{" "}
                    <time dateTime={board.observed_at}>
                      {observationTime(board.observed_at, zone)}
                    </time>
                  </span>
                </>
              )}
              {!board && (query.isPending ? "Loading rankings" : "Rankings unavailable")}
            </div>
          </div>
          <div className="title-actions">
            {changed && (
              <Button
                variant="ghost"
                aria-label="Reset filters"
                title="Reset filters"
                onClick={() => navigate(initial)}
              >
                <RotateCcw />
                <span>Reset</span>
              </Button>
            )}
            {board && <EvidenceSheet board={board} zone={zone} />}
            <Button
              size="icon"
              variant="outline"
              className="refresh"
              aria-label="Refresh rankings"
              title="Refresh rankings"
              disabled={query.isFetching}
              onClick={() => query.refetch()}
            >
              <RefreshCw className={query.isFetching ? "animate-spin" : ""} />
            </Button>
          </div>
        </div>
        <div className="toolbar">
          <Segments
            label="Market"
            options={markets}
            value={family}
            icons={families}
            onChange={market}
          />
          <div className="filters">
            {family === "predictions" && (
              <ChoiceMenu
                label="Category"
                icon={<SlidersHorizontal />}
                options={topics}
                value={category as keyof typeof topics}
                onChange={(category) => adjust({ category })}
              />
            )}
            <ChoiceMenu
              label="Period"
              icon={<CalendarDays />}
              options={periods}
              value={period}
              onChange={(period) => adjust({ period })}
            />
          </div>
        </div>
        {hidden > 0 && (
          <div role="status" className="warning">
            {hidden} selected {hidden === 1 ? "trader belongs" : "traders belong"} to another scope
            or observation. Choosing a new trader replaces that selection.
            <Button variant="outline" onClick={() => setPicks([])}>
              Clear selection
            </Button>
          </div>
        )}
        {query.isError && (
          <div className="warning" role="alert">
            <CircleAlert />
            <span>
              {query.error.message} {board ? "Showing the last verified page." : ""}
            </span>
            {page.cursor && (
              <Button variant="outline" onClick={() => adjust({})}>
                First page
              </Button>
            )}
            <Button variant="outline" onClick={() => query.refetch()}>
              Retry
            </Button>
          </div>
        )}
        {board?.stale && (
          <div role="status" className="warning">
            <CircleAlert />
            Stale evidence. The latest ranking could not be confirmed.
          </div>
        )}
        {board && active && focus && !inspected && (
          <div role="status" className="warning">
            The inspected wallet is no longer on this page. Showing the first trader.
          </div>
        )}
        {query.isPending && <Loading />}
        {board && !active && (
          <Card className="empty">
            <ChartColumn />
            <h2>No traders in this ranking</h2>
            <p>Try a different category or period.</p>
            <Button variant="outline" onClick={() => navigate(initial)}>
              Reset filters
            </Button>
          </Card>
        )}
        {board && active && (
          <>
            <div className="mobile-tabs">
              <Segments
                label="View"
                options={views}
                value={view}
                onChange={setView}
                icons={{ table: <Table2 />, chart: <ChartColumn /> }}
              />
              {family !== "combos" && (
                <ChoiceMenu
                  label="Rank by"
                  options={{ pnl: "By PnL", volume: "By volume" }}
                  value={sort}
                  onChange={sortBy}
                />
              )}
            </div>
            <div className="board-grid" data-view={view}>
              <div className="ranking-column">
                <Card className="rankings">
                  <Rankings
                    board={board}
                    selected={selected}
                    active={active.address}
                    inspect={inspect}
                    toggle={toggle}
                    sortBy={sortBy}
                  />
                  <footer className="paging">
                    <span>
                      {board.rows.length} {board.rows.length === 1 ? "trader" : "traders"}{" "}
                      {page.cursor && !trail.length
                        ? "on this page"
                        : "on page " + (trail.length + 1)}{" "}
                      · {board.total === null ? "Total unknown" : board.total + " total"}
                    </span>
                    <div>
                      <Button
                        variant="outline"
                        size="icon"
                        disabled={!page.cursor}
                        aria-label="Previous page"
                        onClick={() => {
                          if (trail.length) history.back()
                          else adjust({})
                        }}
                      >
                        <ArrowLeft />
                      </Button>
                      <Button
                        variant="outline"
                        size="icon"
                        disabled={!next || cycle || query.isFetching}
                        aria-label="Next page"
                        onClick={() => {
                          if (next)
                            navigate({ ...page, cursor: next }, [...trail, page.cursor ?? ""])
                        }}
                      >
                        <ArrowRight />
                      </Button>
                    </div>
                  </footer>
                </Card>
                {cycle && (
                  <div role="alert" className="warning">
                    The next page repeats. Return to the first page.
                  </div>
                )}
                <div className="coverage">
                  <span>{board.coverage}</span>
                </div>
              </div>
              <aside aria-label="Rank profile and inspected trader">
                <Card className="details">
                  <h2 className="sr-only">Inspected trader</h2>
                  <TraderDetails board={board} row={active} selected={selected} toggle={toggle}>
                    {(!narrow || view === "chart") && (
                      <Suspense fallback={<Skeleton className="h-80" />}>
                        <RankChart
                          key={scope}
                          board={board}
                          active={active.address}
                          inspect={highlight}
                        />
                      </Suspense>
                    )}
                  </TraderDetails>
                </Card>
                <p className="risk">
                  <Info size={16} />
                  Rank reflects {metrics[sort]}. It does not measure copy suitability.
                </p>
              </aside>
            </div>
            <Sheet open={open} onOpenChange={setOpen}>
              <SheetContent>
                {panel === "compare" ? (
                  <Comparison
                    board={board}
                    rows={available.map((p) => p.row)}
                    toggle={toggle}
                    zone={zone}
                  />
                ) : (
                  <>
                    <SheetHeader>
                      <SheetTitle>Trader details</SheetTitle>
                      <SheetDescription>
                        {markets[family]} · {periods[period]} · Rank by {metrics[sort]}
                      </SheetDescription>
                    </SheetHeader>
                    <TraderDetails board={board} row={active} selected={selected} toggle={toggle} />
                  </>
                )}
              </SheetContent>
            </Sheet>
          </>
        )}
        <span className="sr-only" aria-live="polite">
          {selected.length} of 3 traders selected
        </span>
      </main>
    </>
  )
}
