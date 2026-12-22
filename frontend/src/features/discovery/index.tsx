import { PlotBoundary } from "./ui/plot"
import { researchPick } from "@/domain/target"
import { SearchWallet } from "./ui/search"
import { SearchControls, BuyerPages } from "./ui/search-controls"
import { Alert } from "@/components/ui/alert"
import { Empty, EmptyHeader, EmptyTitle, EmptyDescription, EmptyMedia } from "@/components/ui/empty"
import { observationTime, providerTime } from "@/platform/format/time"
import { lazy, Suspense, useState, useCallback, useRef, useLayoutEffect } from "react"
import {
  ArrowLeft,
  ArrowRight,
  CalendarDays,
  ChartCandlestick,
  ChartColumn,
  ChartNoAxesCombined,
  Database,
  CircleAlert,
  GitCompareArrows,
  Layers3,
  RefreshCw,
  RotateCcw,
  SlidersHorizontal,
  Table2,
} from "lucide-react"
import { Button, buttonVariants } from "@/components/ui/button"
import { cn } from "cn"
import { Card } from "@/components/ui/card"
import {
  Sheet,
  SheetContent,
  SheetTitle,
  SheetDescription,
  SheetHeader,
} from "@/components/ui/sheet"
import { Skeleton } from "@/components/ui/skeleton"
import { ChoiceMenu, Segments, ReadFailure } from "@/components/controls"
import { Rankings } from "./ui/rankings"
import { useColumns } from "./state/use-columns"
import { ColumnTools } from "./ui/columns"
import { Comparison, EvidenceSheet, TraderDetails, useAboveViewport } from "./ui/evidence"
import {
  hasVolume,
  metrics,
  type Board,
  type Trader,
  type Period,
} from "@/features/discovery/model/markets"
import { rankingLabel, markets, periods, topics } from "./model/scope"
import { useRankings, type Activation } from "./state/use-rankings"
import { WorkspaceNotice } from "@/workspace/shell"
import { Badge } from "@/components/ui/badge"
import { useStanding } from "./state/use-standing"
import { comparisonLimit } from "./state/comparison"
import type { Target } from "@/domain/target"
const families = {
  predictions: <ChartNoAxesCombined />,
  combos: <Layers3 />,
  perps: <ChartCandlestick />,
}
const views = { table: "Rankings", chart: "Chart" }
type View = keyof typeof views
const RankChart = lazy(() => import("./ui/rank-chart"))
function InspectionSteps({
  gesture,
  board,
  row,
  step,
  close,
}: {
  board: Board
  row: Trader
  gesture: Activation
  step: (next: Trader) => void
  close: () => void
}) {
  const index = board.rows.findIndex((item) => item.address === row.address)
  const pressed = useRef<Trader | undefined>(undefined)
  function move(delta: number) {
    const target = board.rows[index + delta]
    return (
      <Button
        variant="outline"
        className="flex-1 px-2"
        disabled={!target}
        onPointerDown={() => {
          pressed.current = target
        }}
        onPointerCancel={() => {
          pressed.current = undefined
        }}
        onClick={(event) => {
          if (target && (!event.detail || pressed.current === target)) {
            gesture.clearFeedback()
            step(target)
          } else if (pressed.current && target) gesture.reject()
          pressed.current = undefined
        }}
      >
        {delta < 0 ? "Previous trader" : "Next trader"}
      </Button>
    )
  }
  return (
    <div className="grid gap-1">
      <div className="flex flex-wrap gap-x-3 items-center justify-between">
        <Button variant="plain" size="plain" onClick={close}>
          <ArrowLeft aria-hidden /> Back to rankings
        </Button>
        <span role="status" className="text-caption text-muted-foreground tabular-nums">
          {index + 1} of {board.rows.length} on this page
          {gesture.feedback && <span className="block text-warning">{gesture.feedback}</span>}
        </span>
      </div>
      <div className="flex flex-wrap gap-2">
        {move(-1)}
        {move(1)}
      </div>
    </div>
  )
}
const boardLayout =
  "grid grid-cols-[minmax(0,1.75fr)_minmax(21rem,1fr)] items-start gap-(--gap) @max-[68rem]:gap-4 @max-[57rem]:grid-cols-1"
function Loading() {
  return (
    <div className={boardLayout} aria-hidden="true">
      <Card className="p-4 gap-5 [&>div]:flex [&>div]:items-center [&>div]:gap-3">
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

export function Discovery({
  savedPeriod,
  startBudget,
  startWallet,
  zone,
  visible,
  resume,
  restoreComparison = false,
  restoreInspection,
  build,
}: {
  startBudget?: () => void
  startWallet?: () => void
  savedPeriod: Period
  zone: string
  visible: boolean
  resume?: () => void
  restoreComparison?: boolean
  restoreInspection?: string
  build: (intent: Target) => void
}) {
  const [actionsAbove, observeActions] = useAboveViewport(true)
  const sortMenu = useRef<HTMLDivElement>(null)
  const [compactSort, setCompactSort] = useState(false)
  const sortFocus = useRef<HTMLElement | null>(null)
  const previousHeader = useRef<HTMLButtonElement | null>(null)
  // Observe the actual column. The sidebar, table and view switch reflow independently.
  const observeSort = useCallback((element: HTMLButtonElement) => {
    const fit = () => {
      if (element.id === "rank-by-volume") setCompactSort(!element.getClientRects().length)
      if (!element.getClientRects().length && sortFocus.current === element)
        sortMenu.current?.querySelector<HTMLElement>('[role="combobox"]')?.focus()
    }
    const observer = new ResizeObserver(fit)
    observer.observe(element)
    const remember = () => {
      sortFocus.current = element
      previousHeader.current = element
    }
    const forget = () => {
      if (element.getClientRects().length) sortFocus.current = null
    }
    element.addEventListener("focus", remember)
    element.addEventListener("blur", forget)
    fit()
    return () => {
      observer.disconnect()
      element.removeEventListener("focus", remember)
      element.removeEventListener("blur", forget)
      if (sortFocus.current === element) sortFocus.current = null
    }
  }, [])
  const [view, setView] = useState<View>("table")
  const [narrow, setNarrow] = useState(true)
  // The container query owns the breakpoint, including changes to root text size.
  const viewControls = useRef<HTMLDivElement | null>(null)
  // Keyboard activation can arrive before ResizeObserver delivers the new layout.
  const singlePane = useCallback(() => !!viewControls.current?.getClientRects().length, [])
  const chartRequested = useRef(false)
  const positionChart = useCallback(
    (region: HTMLElement | null) => {
      if (!region || !chartRequested.current || !singlePane()) return
      chartRequested.current = false
      region.focus({ preventScroll: true })
      region.scrollIntoView({ block: "start" })
    },
    [singlePane]
  )
  const observeViewControls = useCallback(
    (element: HTMLDivElement) => {
      viewControls.current = element
      const update = () => setNarrow(singlePane())
      update()
      const observer = new ResizeObserver(update)
      observer.observe(element)
      return () => {
        observer.disconnect()
        viewControls.current = null
      }
    },
    [singlePane]
  )

  const {
    rankStart,
    page: { family, category, period, sort, cursor },
    active,
    missingWallet,
    returnFocus,
    scope,
    query,
    board,
    discovery,
    comparison,
    activation,
    isStale,
    changed,
    inspect,
    step,
    highlight,
    market,
    sortBy,
    adjust,
    reset,
    paging,
    panel,
    fullComparison,
    chartOnly,
    expand,
    close,
    compare,
  } = useRankings(savedPeriod, singlePane, visible, restoreComparison)
  useLayoutEffect(() => {
    const previous = sortFocus.current
    if (
      !previous ||
      !visible ||
      (document.activeElement !== document.body && document.activeElement !== previous)
    )
      return
    // Entering the rail can change table fit twice before paint. If the
    // intermediate target was already hidden, recover the original control.
    if (previous.getClientRects().length) {
      if (document.activeElement === document.body) previous.focus()
      return
    }
    if (compactSort) sortMenu.current?.querySelector<HTMLElement>('[role="combobox"]')?.focus()
    else
      (previousHeader.current?.isConnected
        ? previousHeader.current
        : document.getElementById("rank-by-" + sort)
      )?.focus()
  }, [compactSort, sort, visible])
  const research = useStanding(
    { family, category, period, sort },
    build,
    board?.discovery,
    comparison.picks
  )
  const columns = useColumns(
    comparison.picks.some((p) => p.board.discovery) ? comparison.rows.map((r) => r.address) : [],
    board?.discovery ? active?.address : undefined,
    research.compared
  )
  if (!visible)
    return research.pending.length ? (
      <WorkspaceNotice>
        <Alert>
          Discovery · Research save unconfirmed.
          <Button variant="outline" onClick={resume}>
            Check saved research
          </Button>
        </Alert>
      </WorkspaceNotice>
    ) : null
  const sample = board?.discovery
  const tryBuy =
    board &&
    active &&
    family === "predictions" &&
    !isStale &&
    !query.isFetching &&
    !discovery.pending &&
    !board.stale
      ? () => {
          highlight(active)
          build({
            origin: "Rankings",
            picks: [{ ...researchPick(active.address, board), name: active.name }],
          })
        }
      : undefined
  function showList() {
    chartRequested.current = false
    if (chartOnly) expand("chart")
    setView("table")
    requestAnimationFrame(() => {
      const row = active && document.getElementById("inspect-" + active.address)
      if (row?.getClientRects().length) row.focus()
      else rankStart.current?.focus()
    })
  }
  const { rows, hidden, clear } = comparison
  const hasRows = !!board?.rows.length
  const compareBelow =
    actionsAbove && rows.length > 1 && hasRows && !chartOnly && (!narrow || view === "table")
  const compareStyle = "px-2 @max-[36rem]:justify-self-end"
  const compareLabel = (
    <>
      <GitCompareArrows /> Compare{" "}
      <Badge variant={rows.length ? "default" : "secondary"}>
        {rows.length}
        <span aria-hidden="true">/{comparisonLimit}</span>
      </Badge>
      <span className="sr-only">selected {rows.length === 1 ? "trader" : "traders"}</span>
    </>
  )
  const compareAction = (
    <Button
      id="compare-traders"
      variant="ghost"
      className={compareStyle}
      onClick={(event) => compare(event.currentTarget)}
      disabled={!hasRows}
    >
      {compareLabel}
    </Button>
  )
  const missing = missingWallet && (
    <Alert>
      <span
        className="min-w-0 wrap-anywhere"
        tabIndex={-1}
        id={panel !== "trader" ? "standing-" + missingWallet : undefined}
      >
        The inspected wallet is no longer on this page. <code>{missingWallet}</code>
      </span>
    </Alert>
  )
  const freshness = sample ? null : query.isError ? (
    <ReadFailure
      error={query.error}
      resultsId="rankings-heading"
      retry={() => query.refetch()}
      retained={!!board}
    >
      {cursor && (
        <Button variant="outline" onClick={() => adjust({})}>
          First page
        </Button>
      )}
    </ReadFailure>
  ) : board?.stale ? (
    <Alert role="status">
      <CircleAlert /> Stale evidence. The latest ranking could not be confirmed.
    </Alert>
  ) : null
  return (
    <>
      <div className="flex flex-wrap items-center gap-x-2 gap-y-1 mb-2 @min-[55rem]:mb-3">
        <h1
          id="rankings-heading"
          className="@max-[36rem]:text-[1.625rem]"
          ref={rankStart}
          tabIndex={-1}
        >
          Trader discovery
        </h1>
        <div ref={observeActions} className="ms-auto flex max-w-full flex-wrap justify-end">
          {!chartOnly && (
            <Button
              variant="ghost"
              aria-expanded={discovery.advanced}
              onClick={() => {
                setView("table")
                discovery.setAdvanced(!discovery.advanced)
              }}
            >
              {discovery.advanced ? "Back to Standard" : "Find traders"}
            </Button>
          )}
          {/* Keep the observed action row the same size when the single button
              moves. A wrapped heading may still be visible after its actions leave. */}
          {compareBelow ? (
            <span
              aria-hidden="true"
              className={cn(buttonVariants({ variant: "ghost" }), compareStyle, "invisible")}
            >
              {compareLabel}
            </span>
          ) : (
            compareAction
          )}
        </div>
        <div className="flex flex-wrap basis-full justify-between items-center gap-x-1 @min-[55rem]:basis-auto @min-[55rem]:gap-x-4">
          {startBudget && startWallet && (
            <div className="flex flex-wrap gap-x-3 text-sm text-muted-foreground @max-[26rem]:text-caption">
              <Button variant="plain" size="plain" onClick={startBudget}>
                Plan a budget
              </Button>
              <Button variant="plain" size="plain" onClick={startWallet}>
                Public wallets
              </Button>
            </div>
          )}
          <div className="flex flex-wrap items-center gap-1 @max-[36rem]:gap-0">
            {changed && !sample && (
              <Button
                variant="ghost"
                size="responsive"
                aria-label="Reset filters"
                title="Reset filters"
                onClick={reset}
              >
                <RotateCcw />
                <span>Reset</span>
              </Button>
            )}
            <SearchWallet research={research} zone={zone} />
            <EvidenceSheet board={board} zone={zone} />
            {!sample && (
              <Button
                size="icon"
                variant="outline"
                aria-label="Refresh rankings"
                title="Refresh rankings"
                disabled={query.isFetching}
                onClick={() => query.refetch()}
              >
                <RefreshCw className={query.isFetching ? "animate-spin" : ""} />
              </Button>
            )}
          </div>
        </div>
      </div>
      {discovery.advanced && (
        <section aria-label="Advanced discovery" className="mb-3 grid gap-2 border-y py-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2>
              {sample
                ? sample.basis.additional +
                  (sample.basis.additional === 1 ? " buyer" : " buyers") +
                  " outside both samples"
                : "Find buyers beyond the rankings"}
            </h2>
            <Button
              disabled={
                discovery.pending ||
                research.busy ||
                !discovery.status?.can_start ||
                discovery.directoryFailed ||
                !!discovery.uncertain
              }
              onClick={discovery.scan}
            >
              {discovery.pending
                ? "Checking public activity…"
                : discovery.limits.cycles === 2
                  ? "Start two checks"
                  : sample
                    ? "Check again"
                    : "Search once"}
            </Button>
          </div>
          {sample ? (
            <>
              <p>
                Showing {sample.buyers.length} outside the lists
                {(board?.rows.length ?? 0) > sample.buyers.length
                  ? " alongside " +
                    ((board?.rows.length ?? 0) - sample.buyers.length) +
                    " from the all-time board"
                  : ""}
                . Select two to compare.
              </p>
              <p className="text-caption text-muted-foreground">
                Sampled {observationTime(sample.basis.observed_at, zone)} · Activity alone cannot
                establish skill.
              </p>
            </>
          ) : (
            <p>
              Compare up to 100 all-time and 100 weekly Predictions leaders with up to 500 public
              trades from the last 21 days. Three pages per check. No trading.
            </p>
          )}
          <SearchControls discovery={discovery} zone={zone} />
          {sample && <BuyerPages discovery={discovery} />}
          {sample && board && <ColumnTools columns={columns} board={board} />}
          {discovery.historical && (
            <Alert role="status">
              This grant is closed. Review saved evidence in Library or start a new search.
            </Alert>
          )}
          {!!sample?.withheld && (
            <Alert>
              {sample.withheld} buyer records withheld. Event details or timing could not be
              verified.
            </Alert>
          )}
          {discovery.error && !discovery.uncertain && (
            <Alert>
              {discovery.error.message} {sample && "Previous sample retained."}
              {(!discovery.status ||
                (discovery.directoryFailed && !discovery.status.conflicts.length)) && (
                <Button onClick={() => discovery.refresh()}>Check search history</Button>
              )}
            </Alert>
          )}
        </section>
      )}
      <div
        hidden={!!sample}
        className="flex flex-wrap gap-3 justify-between items-center mb-3 @max-[46rem]:gap-2 @max-[46rem]:mb-2"
      >
        <Segments
          className="@max-[46rem]:w-full"
          label="Market"
          options={markets}
          value={family}
          icons={families}
          onChange={market}
        />
        <div className="flex flex-wrap min-w-0 items-center gap-2 @max-[46rem]:w-full @max-[18rem]:flex-col @max-[18rem]:items-stretch">
          {family === "predictions" && (
            <ChoiceMenu
              className="@max-[46rem]:flex-1 @max-[36rem]:text-xs @max-[18rem]:w-full @max-[18rem]:[&>svg:first-child]:hidden"
              label="Category"
              icon={<SlidersHorizontal />}
              options={topics}
              value={category as keyof typeof topics}
              onChange={(category) => adjust({ category })}
            />
          )}
          <ChoiceMenu
            className="@max-[46rem]:flex-1 @max-[36rem]:text-xs @max-[18rem]:w-full @max-[18rem]:[&>svg:first-child]:hidden"
            label="Period"
            icon={<CalendarDays />}
            options={periods}
            value={period}
            onChange={(period) => adjust({ period })}
          />
        </div>
        <div
          ref={observeViewControls}
          className="flex flex-1 @max-[18rem]:basis-full @min-[57rem]:hidden"
        >
          <Segments
            className="flex-1"
            label="View"
            disabled={!hasRows}
            options={views}
            value={view}
            onChange={(next) => {
              setNarrow(singlePane())
              chartRequested.current = next === "chart" && view !== next
              setView(next)
            }}
            icons={{ table: <Table2 />, chart: <ChartColumn /> }}
          />
        </div>
        {hasVolume(family) && (
          <div
            ref={sortMenu}
            hidden={!compactSort}
            className="@max-[18rem]:w-full"
            onFocus={(event) => {
              sortFocus.current = event.target
            }}
            onBlur={(event) => {
              if (event.target.getClientRects().length) sortFocus.current = null
            }}
          >
            <ChoiceMenu
              label="Rank by"
              options={metrics}
              prefix="By "
              className="min-w-[6.25rem] @max-[36rem]:text-xs @max-[18rem]:w-full"
              value={sort}
              onChange={sortBy}
            />
          </div>
        )}
      </div>
      {/* Only results reflow when a response arrives under a held filter or sort. */}
      <div
        className="mb-2 flex flex-wrap items-center gap-x-3 text-caption text-muted-foreground @max-[26rem]:text-xs"
        role="status"
      >
        {board ? (
          <>
            <span className="inline-flex items-center gap-1.5">
              <Database className="size-4" />
              {board.source}
            </span>
            <span>
              {sample
                ? "All-time board"
                : query.isFetching
                  ? "Refreshing"
                  : isStale
                    ? "Last observed"
                    : "Observed"}{" "}
              <time dateTime={board.observed_at}>{observationTime(board.observed_at, zone)}</time>
            </span>
          </>
        ) : query.isPending ? (
          "Loading rankings…"
        ) : (
          "Rankings unavailable"
        )}
      </div>
      {hidden > 0 && (
        <Alert role="status">
          {hidden} selected {hidden === 1 ? "trader belongs" : "traders belong"} to another scope or
          definition. Return to that ranking or clear the selection to choose different wallets.
          <Button variant="outline" onClick={clear}>
            Clear selection
          </Button>
        </Alert>
      )}
      {research.pending.map((item) => (
        <Alert key={item.data.family + item.data.address}>
          <span className="wrap-anywhere">
            {item.conflict ? "Conflict. " : ""}Save unconfirmed for {item.data.family} ·{" "}
            {item.data.address}. An earlier request may still complete.
          </span>
          <Button variant="outline" disabled={research.busy} onClick={() => research.check(item)}>
            Check saved research
          </Button>
          {item.retry && !research.existing(item.data.address, item.data.family) && (
            <Button variant="outline" disabled={research.busy} onClick={() => research.retry(item)}>
              Retry identical bookmark
            </Button>
          )}
        </Alert>
      ))}
      {freshness}
      {missing}
      {!sample && query.isPending && <Loading />}
      {board && !hasRows && sample && (
        <Empty className="bg-surface border">
          <EmptyHeader>
            <EmptyTitle>
              {isStale
                ? "Current count unknown"
                : sample.withheld
                  ? "Buyer records unavailable"
                  : "No buyers match this view"}
            </EmptyTitle>
            <EmptyDescription>
              Return to the first page without starting another search.
            </EmptyDescription>
          </EmptyHeader>
          <Button variant="outline" onClick={() => discovery.browse("seed", 1)}>
            Show original sample
          </Button>
        </Empty>
      )}
      {board && !hasRows && !sample && (
        <Empty className="bg-surface border">
          <EmptyHeader>
            <EmptyMedia variant="icon">
              <ChartColumn />
            </EmptyMedia>
            <EmptyTitle>
              {isStale ? "Current results unknown" : "No traders in this ranking"}
            </EmptyTitle>
            <EmptyDescription>
              {isStale
                ? rankingLabel(board) + " · " + observationTime(board.observed_at, zone, true)
                : "Try a different category or period."}
            </EmptyDescription>
          </EmptyHeader>
          {isStale ? (
            <Button variant="outline" disabled={query.isFetching} onClick={() => query.refetch()}>
              Check this ranking again
            </Button>
          ) : (
            <Button variant="outline" onClick={reset}>
              Reset filters
            </Button>
          )}
        </Empty>
      )}
      {board && hasRows && (
        <>
          <div className={chartOnly ? "grid min-w-0" : boardLayout}>
            <div hidden={chartOnly || (narrow && view === "chart")}>
              <Card className={sample ? "overflow-clip" : undefined}>
                <Rankings
                  layout={sample ? columns.applied : undefined}
                  compatible={columns.pair.compatible}
                  results={sample ? columns.results : undefined}
                  gesture={activation("table")}
                  board={board}
                  selection={comparison}
                  active={active?.address}
                  inspect={inspect}
                  sortBy={sortBy}
                  observeSort={observeSort}
                />
                <footer
                  className={
                    (sample && compareBelow ? "sticky bottom-0 z-10 bg-card " : "") +
                    "flex flex-wrap items-center justify-between gap-2 px-4 py-3 border-t text-caption text-muted-foreground @max-[36rem]:px-2 @max-[36rem]:text-xs [&>div]:flex [&>div]:gap-2"
                  }
                >
                  <span>
                    {sample ? (
                      board.rows.length +
                      " shown · " +
                      sample.basis.participants +
                      " observed participants"
                    ) : (
                      <>
                        {board.rows.length} {board.rows.length === 1 ? "trader" : "traders"}{" "}
                        {paging.number === null ? "on this page" : "on page " + paging.number} ·{" "}
                        {board.total === null ? "Total unknown" : board.total + " total"}
                        {cursor && <> · {paging.distinct} distinct wallets in loaded pages</>}
                      </>
                    )}
                  </span>
                  {compareBelow && compareAction}
                  {!sample && (
                    <div>
                      <Button
                        variant="outline"
                        size="icon"
                        disabled={!cursor}
                        aria-label="Previous page"
                        onClick={paging.previous}
                      >
                        <ArrowLeft className="rtl:-scale-x-100" />
                      </Button>
                      <Button
                        variant="outline"
                        size="icon"
                        disabled={!paging.canAdvance}
                        aria-label="Next page"
                        onClick={paging.advance}
                      >
                        <ArrowRight className="rtl:-scale-x-100" />
                      </Button>
                    </div>
                  )}
                </footer>
              </Card>
              {paging.cycle && <Alert>The next page repeats. Return to the first page.</Alert>}
              <div className="mt-4 px-1 text-caption text-muted-foreground wrap-anywhere">
                <span>{board.coverage}</span>
              </div>
            </div>
            <aside
              className={
                !chartOnly && narrow && view === "table"
                  ? "hidden"
                  : "grid min-w-0 gap-4 @min-[57rem]:sticky @min-[57rem]:top-4"
              }
              aria-label="Rank profile and inspected trader"
            >
              {active ? (
                <Card className="p-4 @container">
                  <h2 className="sr-only">Inspected trader</h2>
                  <TraderDetails
                    columns={sample ? columns : undefined}
                    chartFirst={narrow && view === "chart"}
                    reviewTarget={
                      panel !== "trader" && restoreInspection === "standing-" + active.address
                    }
                    tryBuy={panel === "trader" ? undefined : tryBuy}
                    board={board}
                    row={active}
                    selection={comparison}
                    research={research}
                    zone={zone}
                  >
                    {!sample && (chartOnly || !narrow || view === "chart") && (
                      <PlotBoundary returnToList={showList}>
                        <Suspense fallback={<Skeleton className="h-80" />}>
                          <RankChart
                            position={positionChart}
                            stale={!!isStale}
                            refreshing={query.isFetching}
                            gesture={activation("chart")}
                            key={scope}
                            board={board}
                            active={active.address}
                            inspect={highlight}
                            expanded={chartOnly}
                            toggle={chartOnly || !narrow ? () => expand("chart") : undefined}
                            returnToList={showList}
                          />
                        </Suspense>
                      </PlotBoundary>
                    )}
                  </TraderDetails>
                </Card>
              ) : chartOnly ? (
                <Button onClick={showList}>Restore rankings</Button>
              ) : (
                <p>Select a trader in the rankings to inspect their details.</p>
              )}
            </aside>
          </div>
        </>
      )}
      {board && (
        <Sheet open={panel !== null} onOpenChange={close}>
          <SheetContent
            className={
              panel === "compare"
                ? fullComparison
                  ? "w-full gap-3"
                  : "w-full max-w-[68rem] gap-3 max-[639px]:gap-1 max-[639px]:p-3 max-[420px]:p-3"
                : "w-full max-w-[30rem]"
            }
            side="right"
            initialFocus={
              restoreComparison && panel === "compare"
                ? () =>
                    (restoreInspection && document.getElementById(restoreInspection)) ||
                    document.getElementById("comparison-budget") ||
                    document.getElementById("comparison-title")
                : panel === "trader" &&
                    restoreInspection &&
                    (restoreInspection === "try-" + active?.address ||
                      restoreInspection === "standing-" + (active?.address ?? missingWallet))
                  ? () => document.getElementById(restoreInspection)
                  : undefined
            }
            finalFocus={returnFocus}
          >
            {panel === "compare" && freshness}
            {panel === "compare" ? (
              <Comparison
                columns={sample ? columns : undefined}
                expansion={
                  <Button
                    type="button"
                    className={fullComparison ? "" : "max-[68rem]:hidden"}
                    variant="ghost"
                    id="expand-comparison"
                    onClick={() => expand("comparison")}
                  >
                    {fullComparison ? "Restore comparison" : "Expand comparison"}
                  </Button>
                }
                board={board}
                selection={comparison}
                zone={zone}
                research={research}
                build={() => {
                  build({
                    origin: "Comparison",
                    ...(comparison.earlier && { boardTime: board.observed_at }),
                    picks: comparison.picks.map(({ row, board }) => ({
                      ...researchPick(row.address, board),
                      name: row.name,
                    })),
                  })
                }}
              />
            ) : (
              <>
                <SheetHeader>
                  <SheetTitle>Trader details</SheetTitle>
                  <SheetDescription>
                    {rankingLabel(board)} · {board.source}
                    <br />
                    Observed {observationTime(board.observed_at, zone, true)} ·{" "}
                    {providerTime(board.provider_at, zone)}
                  </SheetDescription>
                </SheetHeader>
                {active && (
                  <InspectionSteps
                    gesture={activation("sheet")}
                    board={board}
                    row={active}
                    step={step}
                    close={close}
                  />
                )}
                {freshness}
                {active ? (
                  <TraderDetails
                    columns={sample ? columns : undefined}
                    reviewTarget={restoreInspection === "standing-" + active.address}
                    tryBuy={panel === "trader" ? tryBuy : undefined}
                    board={board}
                    row={active}
                    selection={comparison}
                    research={research}
                    zone={zone}
                  />
                ) : (
                  <div id={"standing-" + missingWallet} tabIndex={-1}>
                    {missing}
                    <Button variant="outline" onClick={close}>
                      Back to rankings
                    </Button>
                  </div>
                )}
              </>
            )}
          </SheetContent>
        </Sheet>
      )}
      <span className="sr-only" aria-live={panel === "compare" ? "off" : "polite"}>
        {rows.length} of {comparisonLimit} traders selected
      </span>
    </>
  )
}
