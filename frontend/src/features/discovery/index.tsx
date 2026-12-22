import { PlotBoundary } from "./ui/plot"
import { researchPick } from "@/domain/target"
import { SearchWallet } from "./ui/search"
import { ResearchPanel } from "./ui/research-panel"
import { ComparisonPreview, comparisonView } from "./ui/comparison-summary"
import { Alert } from "@/components/ui/alert"
import { Empty, EmptyHeader, EmptyTitle, EmptyDescription, EmptyMedia } from "@/components/ui/empty"
import { observationTime, providerTime } from "@/platform/format/time"
import { lazy, Suspense, useState, useRef } from "react"
import {
  ArrowLeft,
  CalendarDays,
  ChartColumn,
  PanelRightClose,
  PanelRightOpen,
  Database,
  CircleAlert,
  GitCompareArrows,
  RefreshCw,
  RotateCcw,
  SlidersHorizontal,
} from "lucide-react"
import { Button, buttonVariants } from "@/components/ui/button"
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
import { RankingCard } from "./ui/ranking-card"
import { Rankings } from "./ui/rankings"
import { useColumns } from "./state/use-columns"
import { Comparison, EvidenceSheet, TraderDetails, useAboveViewport } from "./ui/evidence"
import {
  hasVolume,
  metrics,
  type Board,
  type Trader,
  type Period,
} from "@/features/discovery/model/markets"
import { rankingLabel, marketScope, markets, periods, topics } from "./model/scope"
import { useRankings, type Activation } from "./state/use-rankings"
import { WorkspaceNotice } from "@/workspace/shell"
import { Badge } from "@/components/ui/badge"
import { useStanding } from "./state/use-standing"
import { comparisonLimit } from "./state/comparison"
import type { BuyerReturn, Target } from "@/domain/target"
import { views, useRankingPanes, useRankingSort, useComparisonFocus } from "./ui/ranking-layout"
const RankChart = lazy(() => import("./ui/rank-chart"))
// Share the spare width after measuring the labels. Equal columns split long words.
const rankingFilter =
  "@max-[46rem]:flex-auto @max-[36rem]:[&>svg:first-child]:hidden @max-[36rem]:gap-1 @max-[22rem]:px-1 @max-[18rem]:w-full"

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
  restoreReview,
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
  restoreReview?: BuyerReturn
  build: (intent: Target) => void
}) {
  const [actionsAbove, observeActions] = useAboveViewport(true)
  const [hidePanel, setHidePanel] = useState(false)
  const { attachCompare, fromInspector, restoreDetails } = useComparisonFocus()
  const { view, narrow, singlePane, observeViewControls, chooseView, positionChart } =
    useRankingPanes()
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
  const { compactSort, observeSort, menuProps } = useRankingSort(sort, visible)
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
  const publication = sample?.publication
  const sameSample =
    publication &&
    comparison.picks.every(({ board }) => {
      const pick = board.discovery?.publication
      return (
        pick?.reference === publication.reference &&
        pick.cycle === publication.cycle &&
        pick.revision === publication.revision
      )
    })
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
            publication,
            picks: [{ ...researchPick(active.address, board), name: active.name }],
          })
        }
      : undefined
  function showList() {
    if (chartOnly) expand("chart")
    chooseView("table")
    requestAnimationFrame(() => {
      const row = active && document.getElementById("inspect-" + active.address)
      if (row?.getClientRects().length) row.focus()
      else rankStart.current?.focus()
    })
  }
  const { rows, hidden, hiddenBoard, clear, closePreview } = comparison
  const hasRows = !!board?.rows.length
  // Place the action before a pick so checking a row cannot cover its own target.
  const compareBelow = actionsAbove && hasRows && !chartOnly && (!narrow || view === "table")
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
  const compareClass = "@max-[36rem]:px-2 @max-[36rem]:text-xs @max-[36rem]:[&>svg]:hidden"
  const summary = board
    ? comparisonView(comparison, board, !!isStale || (!sample && query.isFetching))
    : null
  const returnScope =
    hiddenBoard &&
    !hiddenBoard.discovery &&
    board &&
    !sample &&
    (hiddenBoard.family !== board.family ||
      hiddenBoard.period !== board.period ||
      hiddenBoard.category !== board.category)
      ? marketScope(
          hiddenBoard.family,
          hiddenBoard.period,
          hiddenBoard.sort,
          hiddenBoard.category ?? undefined
        )
      : undefined
  const preview =
    !narrow &&
    !chartOnly &&
    !sample &&
    !restoreInspection &&
    rows.length >= 2 &&
    !comparison.previewClosed
  const compareAction = (
    <Button
      id="compare-traders"
      ref={attachCompare}
      className={compareClass}
      variant={rows.length >= 2 ? "default" : "ghost"}
      onClick={(event) => {
        closePreview()
        compare(event.currentTarget)
      }}
      disabled={!hasRows || !!hidden}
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
      <div className="flex flex-wrap items-center gap-x-2 gap-y-1 mb-2 @min-[57rem]:mb-3">
        <h1
          id="rankings-heading"
          className="me-auto @max-[36rem]:text-[1.55rem] @max-[24rem]:text-[1.375rem] @max-[22rem]:text-xl"
          ref={rankStart}
          tabIndex={-1}
        >
          Trader discovery
        </h1>
        <div className="flex flex-wrap items-center gap-1 @max-[36rem]:gap-0">
          {changed && !sample && (
            <Button
              variant="ghost"
              size="icon"
              aria-label="Reset filters"
              title="Reset filters"
              onClick={reset}
            >
              <RotateCcw />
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
        <div
          ref={observeActions}
          className="flex flex-wrap gap-1 items-center @max-[57rem]:w-full @max-[57rem]:justify-end"
        >
          <div ref={observeViewControls} className="flex me-auto @min-[57rem]:hidden">
            {!sample && (
              <Segments
                className="flex-1"
                itemClassName="@max-[36rem]:px-1.5 @max-[36rem]:text-xs"
                label="View"
                disabled={!hasRows}
                options={views}
                value={view}
                onChange={chooseView}
              />
            )}
          </div>

          {!chartOnly && (
            <Button
              variant="outline"
              className="@max-[36rem]:px-2 @max-[36rem]:text-xs"
              title={
                discovery.advanced ? "Return to the rankings" : "Find buyers outside the rankings"
              }
              aria-expanded={discovery.advanced}
              onClick={() => {
                chooseView("table")
                discovery.setAdvanced(!discovery.advanced)
              }}
            >
              <SlidersHorizontal className="@max-[36rem]:hidden" />
              {discovery.advanced ? "Back to Standard" : "Buyer research"}
            </Button>
          )}
          {compareBelow ? (
            <span
              aria-hidden="true"
              className={buttonVariants({
                variant: "ghost",
                className: compareClass + " invisible",
              })}
            >
              {compareLabel}
            </span>
          ) : (
            compareAction
          )}
        </div>
      </div>
      {discovery.advanced && (
        <ResearchPanel
          discovery={discovery}
          restore={restoreReview}
          selected={sameSample ? comparison.picks.map(({ row }) => row.address) : []}
          build={build}
          busy={research.busy}
          board={board}
          columns={columns}
          zone={zone}
        />
      )}
      <div hidden={!!sample} className="flex flex-wrap gap-3 items-center mb-2 @max-[46rem]:gap-2">
        <Segments
          className="@max-[46rem]:w-full"
          label="Market"
          options={markets}
          value={family}
          onChange={market}
        />
        <div className="flex flex-1 flex-wrap min-w-0 items-center gap-2 @max-[46rem]:basis-full @max-[18rem]:flex-col @max-[18rem]:items-stretch">
          {family === "predictions" && (
            <ChoiceMenu
              className={rankingFilter}
              label="Category"
              icon={<SlidersHorizontal />}
              options={topics}
              value={category as keyof typeof topics}
              onChange={(category) => adjust({ category })}
            />
          )}
          <ChoiceMenu
            className={rankingFilter}
            label="Period"
            icon={<CalendarDays />}
            options={periods}
            value={period}
            onChange={(period) => adjust({ period })}
          />
          {hasVolume(family) && (
            <div {...menuProps} hidden={!compactSort} className="@max-[18rem]:w-full">
              <ChoiceMenu
                label="Rank by"
                options={metrics}
                prefix="By "
                className={"min-w-[5.5rem] " + rankingFilter}
                value={sort}
                onChange={sortBy}
              />
            </div>
          )}
        </div>
        {!chartOnly && (
          <Button
            variant="outline"
            size="icon"
            className="@max-[57rem]:hidden"
            title={hidePanel ? "Show trader details" : "Hide trader details"}
            aria-label={hidePanel ? "Show trader details" : "Hide trader details"}
            aria-expanded={!hidePanel}
            onClick={() => setHidePanel((v) => !v)}
          >
            {hidePanel ? <PanelRightOpen /> : <PanelRightClose />}
          </Button>
        )}
      </div>
      <div
        className="mb-2 flex flex-wrap items-center gap-x-3 text-caption text-muted-foreground @max-[26rem]:text-xs"
        role="status"
      >
        {board ? (
          <>
            <span className="inline-flex items-center gap-1.5">
              <Database className="size-4 @max-[36rem]:hidden" />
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
          <span className="min-w-0 grow basis-80">
            {hidden} {hidden === 1 ? "pick" : "picks"} saved in this tab for{" "}
            <strong>{hiddenBoard && rankingLabel(hiddenBoard)}</strong>.{" "}
            {!returnScope && "These picks use different evidence. Clear them to select others."}
          </span>
          {returnScope && (
            <Button
              variant="outline"
              onClick={() => {
                adjust(returnScope)
                rankStart.current?.focus()
              }}
            >
              Return to ranking
            </Button>
          )}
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
          <div className={chartOnly || (hidePanel && !narrow) ? "grid min-w-0" : boardLayout}>
            <div hidden={chartOnly || (narrow && view === "chart")}>
              <RankingCard
                board={board}
                paging={paging}
                cursor={cursor}
                compare={compareBelow && compareAction}
              >
                <Rankings
                  layout={sample ? columns.applied : undefined}
                  compatible={columns.pair.compatible}
                  results={sample ? columns.results : undefined}
                  gesture={activation("table")}
                  board={board}
                  selection={comparison}
                  active={preview && !hidePanel ? undefined : active?.address}
                  inspect={(row, trigger) => {
                    closePreview()
                    if (!narrow) setHidePanel(false)
                    inspect(row, trigger)
                  }}
                  sortBy={sortBy}
                  observeSort={observeSort}
                />
              </RankingCard>
              {paging.cycle && <Alert>The next page repeats. Return to the first page.</Alert>}
              <div className="mt-4 px-1 text-caption text-muted-foreground wrap-anywhere">
                <span>{board.coverage}</span>
              </div>
              {startBudget && startWallet && (
                <div className="flex flex-wrap gap-x-4 px-1 mt-1 text-sm text-muted-foreground @max-[26rem]:text-caption">
                  <Button variant="plain" size="plain" onClick={startBudget}>
                    Plan a budget
                  </Button>
                  <Button variant="plain" size="plain" onClick={startWallet}>
                    Public wallets
                  </Button>
                </div>
              )}
            </div>

            <aside
              className={
                !chartOnly && (narrow ? view === "table" : hidePanel)
                  ? "hidden"
                  : "grid min-w-0 gap-4 @min-[57rem]:sticky @min-[57rem]:top-4"
              }
              aria-label="Rank profile and inspected trader"
            >
              {preview && summary ? (
                <Card className="p-4 @container">
                  <ComparisonPreview
                    zone={zone}
                    summary={summary}
                    dismiss={() => {
                      closePreview()
                      restoreDetails(active?.address)
                    }}
                    open={compare}
                  />
                </Card>
              ) : null}
              {active ? (
                <Card hidden={preview} className="p-4 @container">
                  <h2 className="sr-only">Inspected trader</h2>
                  <TraderDetails
                    columns={sample ? columns : undefined}
                    chartFirst={narrow && view === "chart"}
                    onPanelPick={fromInspector}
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
                            visible={!preview}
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
              ) : preview ? null : chartOnly ? (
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
                summary={summary!}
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
                    publication: sameSample ? publication : undefined,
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
                  <SheetDescription className="text-caption">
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
        {rows.length} of {comparisonLimit} traders selected{hidden ? " in this ranking" : ""}
      </span>
    </>
  )
}
