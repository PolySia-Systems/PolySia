import { comparisonGroup, restorePicks, type Group } from "./state/collection"
import type { SavedComparison } from "@/domain/saved-comparison"
import { TraderTiming } from "@/workspace/copy-progress"
import { PlotBoundary } from "./ui/plot"
import { researchPick } from "@/domain/target"
import { ResearchShortcuts, type ResearchTools } from "@/workspace/research"
import { SearchWallet, WatchedProfile } from "./ui/search"
import { useBudgetVisit } from "./state/budget"
import { BudgetSearch } from "./ui/budget"
import { ReviewBuyers } from "./ui/review-buyers"
import { ResearchPanel } from "./ui/research-panel"
import { ObservationPeriod, SimulationBasis, useObservationPeriod } from "./ui/observation-period"
import { ComparisonPreview, comparisonView } from "./ui/comparison-summary"
import { Alert } from "@/components/ui/alert"
import { Empty, EmptyHeader, EmptyTitle, EmptyDescription, EmptyMedia } from "@/components/ui/empty"
import { observationTime, providerTime } from "@/platform/format/time"
import { lazy, Suspense, useCallback, useLayoutEffect, useState, useEffect, useRef } from "react"
import {
  ArrowLeft,
  ChevronLeft,
  ChevronRight,
  Trophy,
  Wallet,
  ScanSearch,
  Diff,
  CalendarDays,
  ChartColumn,
  PanelRightClose,
  PanelRightOpen,
  Database,
  CircleAlert,
  GitCompareArrows,
  Star,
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
import { ChoiceMenu, Segments, ReadFailure, toolbar } from "@/components/controls"
import { RankingFooter } from "./ui/ranking-footer"
import { Rankings } from "./ui/rankings"
import {
  copyDuration,
  filterPage,
  unrestricted,
  type PageFilter,
  type FieldId,
  overview,
  missingReplays,
  readingOrder,
} from "./model/columns"
import { useColumns } from "./state/use-columns"
import { Comparison, EvidenceSheet, TraderDetails, useAboveViewport } from "./ui/evidence"
import {
  traderIdentities,
  evidenceSource,
  hasVolume,
  metrics,
  type Trader,
  type Period,
} from "@/features/discovery/model/markets"
import { rankingLabel, marketScope, markets, periods, topics } from "./model/scope"
import { useRankings, type Activation } from "./state/use-rankings"
import { AppliedFilters, TraderFilters } from "./ui/filters"
import { matchesList, PageHeading, ListHeader } from "@/workspace/page-tools"
import { useTableRoom } from "@/components/ui/sidebar"
import { WorkspaceNotice } from "@/workspace/shell"
import { Badge } from "@/components/ui/badge"
import { useStanding } from "./state/use-standing"
import { useFilterText } from "./state/use-profile"
import { comparisonLimit } from "./state/comparison"
import type { BuyerReturn, Target } from "@/domain/target"
import { views, useRankingPanes, useRankingSort, useComparisonFocus } from "./ui/ranking-layout"
const RankChart = lazy(() => import("./ui/rank-chart"))
// Share the spare width after measuring the labels. Equal columns split long words.
const rankingFilter =
  toolbar.field +
  " before:border before:border-border before:bg-surface @max-[46rem]:flex-auto @max-[36rem]:[&>svg:first-child]:hidden @max-[36rem]:gap-1 @max-[22rem]:px-1 @max-[18rem]:w-full"

function InspectionSteps({
  gesture,
  rows,
  row,
  step,
  close,
}: {
  rows: Trader[]
  row: Trader
  gesture: Activation
  step: (next: Trader) => void
  close: () => void
}) {
  const index = rows.findIndex((item) => item.address === row.address)
  const pressed = useRef<Trader | undefined>(undefined)
  function move(delta: number) {
    const target = rows[index + delta]
    return (
      <Button
        variant="ghost"
        size="icon"
        title={delta < 0 ? "Previous trader" : "Next trader"}
        aria-label={delta < 0 ? "Previous trader" : "Next trader"}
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
        {delta < 0 ? <ChevronLeft aria-hidden /> : <ChevronRight aria-hidden />}
      </Button>
    )
  }
  return (
    <div className="flex flex-wrap items-center gap-x-2 pe-12 border-b pb-1">
      <Button
        variant="plain"
        size="plain"
        className="me-auto gap-1.5 hover:text-primary"
        onClick={close}
        title="Back to rankings"
      >
        <ArrowLeft aria-hidden /> <span className="@max-[22rem]:sr-only">Back to rankings</span>
      </Button>
      <span role="status" className="text-caption text-muted-foreground tabular-nums">
        {index + 1} of {rows.length}
        <span className="sr-only"> on this page</span>
        {gesture.feedback && <span className="block text-warning">{gesture.feedback}</span>}
      </span>
      <div className="flex">
        {move(-1)}
        {move(1)}
      </div>
    </div>
  )
}
const boardLayout =
  "grid grid-cols-[minmax(0,1fr)_clamp(22rem,32%,25rem)] items-start gap-5 @max-[68rem]:gap-4 @max-[57rem]:grid-cols-1"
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
  saveComparison,
  openLibrary,
  savedPeriod,
  shortcuts,
  resumePublished = false,
  requestedProfile,
  consumed,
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
  saveComparison: (group: SavedComparison) => void
  openLibrary: () => void
  shortcuts: ResearchTools
  resumePublished?: boolean
  requestedProfile?: string
  consumed: () => void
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
  const [advanced, setAdvanced] = useState(true)
  const [budgetOpen, setBudgetOpen] = useState(false)
  const [filtersOpen, setFiltersOpen] = useState(false)
  const [differences, setDifferences] = useState(false)
  const footer = useRef<HTMLElement>(null)
  const focusSearch = useRef<() => void>(null)
  const [terms, setTerms] = useState({ board: "", buyers: "" })
  const [focusMetric, setFocusMetric] = useState<{ view: string; field: FieldId }>()
  const [filter, onFilter] = useState<PageFilter>(unrestricted)
  const [stars, star] = shortcuts.marks
  const actionsGroup = useRef<HTMLDivElement>(null)
  const pendingAction = useRef<string | undefined>(undefined)
  const rememberRankingAction = useCallback(() => {
    const current = document.activeElement
    pendingAction.current =
      current instanceof HTMLElement && actionsGroup.current?.contains(current)
        ? current.dataset.rankingAction
        : undefined
  }, [])
  const [hidePanel, setHidePanel] = useState<boolean>()
  const { attachCompare, fromInspector, restoreDetails } = useComparisonFocus()
  const { view, narrow, singlePane, observeViewControls, chooseView, positionChart } =
    useRankingPanes(rememberRankingAction)
  useLayoutEffect(() => {
    const action = pendingAction.current
    pendingAction.current = undefined
    if (!action || document.activeElement !== document.body) return
    const actions = actionsGroup.current
    const target =
      actions?.querySelector<HTMLElement>('[data-ranking-action="' + action + '"]') ??
      actions?.querySelector<HTMLElement>('[data-ranking-action="differences"]')
    if (target?.getClientRects().length && !target.closest('[inert],[aria-hidden="true"]'))
      target.focus()
  }, [narrow])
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
    buyerSource,
    changeSource,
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
    panel: requestedPanel,
    buyerInspected,
    inspectedMetric,
    discardInspection,
    fullComparison,
    chartOnly,
    expand,
    close,
    compare,
  } = useRankings(savedPeriod, singlePane, visible, restoreComparison, resumePublished)
  const { compactSort, observeSort, menuProps } = useRankingSort(sort, visible)
  const research = useStanding(
    { family, category, period, sort },
    build,
    board?.discovery,
    comparison.picks
  )
  const budgetVisit = useBudgetVisit(research.scope)
  const enriched = !!board?.discovery?.buyers.some((buyer) => buyer.automatic)
  const baseColumns = useColumns(
    comparison.picks.some((p) => p.board.discovery) ? comparison.rows.map((r) => r.address) : [],
    board?.discovery ? active?.address : undefined,
    research.compared,
    enriched,
    board
  )
  const sample = board?.discovery
  const observation = useObservationPeriod(
    board,
    baseColumns.question,
    comparison.picks,
    !!isStale || query.isFetching
  )
  const [unavailableGroup, reportUnavailable] = useState(false)
  const [pendingGroup, requestGroup] = useState<Group>()
  const awaitingBoard = buyerSource ? discovery.pending : query.isFetching
  if (pendingGroup && (!visible || requestedPanel !== "compare")) requestGroup(undefined)
  else if (pendingGroup && !awaitingBoard) {
    const restored = board && !isStale && restorePicks(pendingGroup, board)
    reportUnavailable(!restored)
    if (restored) {
      comparison.restore(restored)
      observation.restore(
        restored.map(({ row }) => row.address).join("/"),
        pendingGroup.period,
        pendingGroup
      )
    }
    requestGroup(undefined)
  }
  if (unavailableGroup && requestedPanel !== "compare") reportUnavailable(false)
  const columns = observation.projected
    ? { ...baseColumns, results: observation.projected }
    : baseColumns
  const unavailable =
    !advanced && board && sample ? missingReplays(board, columns.results) : undefined
  const layout = sample
    ? advanced
      ? columns.applied
      : overview(columns.applied, enriched, !!unavailable)
    : undefined
  const detailColumns = layout ? { ...columns, applied: layout, overview: !advanced } : undefined
  const sourceKey: "board" | "buyers" = buyerSource ? "buyers" : "board"
  const source = {
    label: "Data source",
    options: { board: "Leaderboard", buyers: "Buyer research" },
    value: sourceKey,
    onChange: (choice: "board" | "buyers") => {
      chooseView("table")
      changeSource(choice === "buyers")
    },
  }
  const filterText = useFilterText()
  const term = terms[sourceKey]
  const changeTerm = (value: string) => {
    setTerms((previous) => ({ ...previous, [sourceKey]: value }))
    if (value) chooseView("table")
  }
  const [reading, setReading] = useState(false)
  const canFocus = visible && !!sample
  const focused = canFocus && reading
  useTableRoom(focused ? "focus" : visible && !!layout)
  useEffect(() => {
    if (!focused) return
    const leave = (event: KeyboardEvent) => {
      if (
        event.defaultPrevented ||
        event.isComposing ||
        event.key !== "Escape" ||
        document.querySelector(
          "[role=dialog]:not([data-closed]),[aria-expanded=true][aria-haspopup]"
        )
      )
        return
      setReading(false)
      document.getElementById("focus-table")?.focus()
    }
    window.addEventListener("keydown", leave)
    return () => window.removeEventListener("keydown", leave)
  }, [focused])
  const ordered =
    board && sample
      ? readingOrder(columns.applied, board, columns.results, columns.pair.compatible)
      : (board?.rows ?? [])
  const matching = term.trim()
    ? ordered.filter((row) => matchesList(term, row.address, row.name))
    : ordered
  const applyFilters = (options: PageFilter) =>
    board && sample
      ? filterPage(matching, board, options, stars, columns.results)
      : options.starred
        ? matching.filter((row) => stars.has(row.address))
        : matching
  const displayed = applyFilters(filter)
  const onlyStarred =
    filter.starred && filter.kind === "all" && !Object.values(filter.bounds).some(Boolean)
  const matchingActive = !!active && displayed.includes(active)
  // An inspection without its original wallet, snapshot or visible row is no
  // longer a dialog entry. Otherwise Back from a new sheet would reopen it.
  const orphaned =
    buyerSource &&
    requestedPanel === "trader" &&
    (!buyerInspected || !active || !displayed.includes(active))
  useEffect(() => {
    if (orphaned) discardInspection()
  }, [discardInspection, orphaned])
  const panel = orphaned ? null : requestedPanel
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
  const selected = sameSample ? comparison.picks.map(({ row }) => row.address) : []
  const grant = discovery.status?.history.find(
    (g) => g.search === publication?.reference && g.available
  )
  const review = sample && board && (
    <ReviewBuyers
      key={JSON.stringify([publication, selected])}
      sample={sample}
      restore={restoreReview}
      selected={selected}
      zone={zone}
      completed={grant?.completed}
      disabled={
        research.busy || discovery.pending || !!discovery.uncertain || discovery.directoryFailed
      }
      build={grant?.current && grant.phase !== "stopped" ? build : undefined}
      board={board}
    />
  )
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
            picks: [
              {
                ...researchPick(active.address, evidenceSource(board, active.address)),
                name: active.name,
              },
            ],
          })
        }
      : undefined
  const findInBuyers =
    !buyerSource && active && tryBuy
      ? () => {
          setAdvanced(true)
          columns.choose("all")
          onFilter(unrestricted)
          setTerms((previous) => ({ ...previous, buyers: active.address }))
          chooseView("table")
          changeSource(true)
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
  const compareBelow =
    !focused && actionsAbove && hasRows && !chartOnly && (!narrow || view === "table")
  const compareLabel = (
    <>
      <GitCompareArrows /> Compare{" "}
      <Badge
        className={
          rows.length
            ? "bg-transparent text-inherit border-transparent px-0 tabular-nums"
            : "sr-only"
        }
      >
        {rows.length}
        <span aria-hidden="true" className={sample ? "@max-[25rem]:hidden" : undefined}>
          /{comparisonLimit}
        </span>
      </Badge>
      <span className="sr-only">selected {rows.length === 1 ? "trader" : "traders"}</span>
    </>
  )
  const compareClass =
    toolbar.action +
    " @min-[36rem]:px-4 @min-[36rem]:font-semibold @max-[36rem]:[&>svg]:hidden" +
    (sample ? " @max-[22rem]:px-1.5 @max-[22rem]:gap-1" : "")
  const summary = board
    ? comparisonView(comparison, board, !!isStale || (!sample && query.isFetching), observation)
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
  const panelHidden = hidePanel ?? !preview
  const detailsVisible = chartOnly || (narrow ? view === "chart" : !panelHidden)
  const compareAction = (
    <Button
      id="compare-traders"
      data-act="compare"
      data-ranking-action="compare"
      ref={attachCompare}
      className={compareClass}
      variant="default"
      onClick={(event) => {
        closePreview()
        compare(event.currentTarget)
      }}
      disabled={!hasRows || !!hidden}
    >
      {compareLabel}
    </Button>
  )
  const compareControl = (
    <div ref={observeActions} className="flex items-center">
      {compareBelow ? (
        <span
          aria-hidden="true"
          className={buttonVariants({ variant: "ghost", className: compareClass + " invisible" })}
        >
          {compareLabel}
        </span>
      ) : (
        compareAction
      )}
    </div>
  )
  // Keep the keyboard sequence aligned with the visible controls on each layout.
  function setMode(advanced: boolean) {
    chooseView("table")
    setAdvanced(advanced)
  }
  const modeControl = (
    <>
      {(stars.size > 0 || filter.starred) && (
        <Button
          variant="ghost"
          size="icon"
          aria-label="Starred on this page"
          title="Starred on this page"
          aria-pressed={filter.starred}
          onClick={() => {
            chooseView("table")
            onFilter((current) => ({ ...current, starred: !current.starred }))
          }}
        >
          <Star aria-hidden className={filter.starred ? "fill-current text-primary" : undefined} />
        </Button>
      )}
      <Segments
        label="Discovery mode"
        className={toolbar.group}
        itemClassName={toolbar.option + " data-pressed:shadow-none! text-xs! @max-[22rem]:px-1!"}
        value={advanced ? "advanced" : "standard"}
        options={{ standard: "Standard", advanced: "Advanced" }}
        onChange={(mode) => setMode(mode === "advanced")}
      />
    </>
  )
  const rankingActions = buyerSource ? (
    hasRows && compareControl
  ) : (
    <div
      key="ranking-actions"
      ref={actionsGroup}
      className="flex flex-wrap items-center ms-auto gap-x-1 @max-[36rem]:w-full @max-[36rem]:justify-between [@media(max-height:27rem)]:w-auto!"
    >
      {narrow && !chartOnly && modeControl}
      {!chartOnly && (
        <Button
          aria-label="Differences"
          data-ranking-action="differences"
          aria-pressed={differences}
          variant="ghost"
          className="text-caption px-3 text-muted-foreground aria-pressed:text-primary aria-pressed:bg-picked @max-[36rem]:text-xs @max-[36rem]:px-2"
          onClick={() => {
            chooseView("table")
            setDifferences(!differences)
          }}
          title="Show differences from the inspected trader"
        >
          <Diff />
          <span className="@max-[32rem]:sr-only">Differences</span>
        </Button>
      )}
      {!chartOnly && !narrow && (
        <Button
          data-ranking-action="details"
          variant="ghost"
          size="icon"
          className="text-muted-foreground"
          title={panelHidden ? "Show trader details" : "Hide trader details"}
          aria-label={panelHidden ? "Show trader details" : "Hide trader details"}
          aria-expanded={!panelHidden}
          onClick={() => setHidePanel(!panelHidden)}
        >
          {panelHidden ? <PanelRightOpen /> : <PanelRightClose />}
        </Button>
      )}
      {compareControl}
    </div>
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
  const inspectedSource =
    board && active && panel === "trader" ? evidenceSource(board, active.address) : board
  const heading = (
    <PageHeading
      id="rankings-heading"
      headingRef={rankStart}
      title="Trader discovery"
      count={board ? displayed.length : null}
    />
  )
  const freshness = buyerSource ? null : query.isError ? (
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

  function keepAboveFooter(event: React.FocusEvent<HTMLDivElement>) {
    const target = event.target
    if (
      !(sample || compareBelow) ||
      !target.matches(":focus-visible") ||
      !target.closest("#results")
    )
      return
    requestAnimationFrame(() => {
      const dock = footer.current
      if (!dock || document.activeElement !== target) return
      const box = target.getBoundingClientRect()
      const bar = dock.getBoundingClientRect()
      if (box.bottom > bar.top && box.top < bar.bottom)
        target.scrollIntoView({ block: "center", inline: "nearest", behavior: "instant" })
    })
  }
  return (
    <>
      {requestedProfile && (
        <WatchedProfile
          address={requestedProfile}
          zone={zone}
          research={research}
          close={consumed}
        />
      )}
      <ResearchShortcuts
        {...shortcuts}
        disabled={!hasRows || !!hidden}
        compare={(trigger) => {
          closePreview()
          compare(trigger)
        }}
      />

      <div
        id="discovery"
        className={focused ? "flex h-dvh flex-col pt-1" : "contents"}
        onFocusCapture={keepAboveFooter}
      >
        <ListHeader
          discovery
          basis={
            buyerSource && (
              <SimulationBasis
                board={board}
                rows={displayed}
                blocked={!!isStale || query.isFetching}
                results={columns.results}
              />
            )
          }
          period={
            buyerSource &&
            board &&
            sample &&
            hasRows && (
              <ObservationPeriod
                observation={observation}
                board={board}
                rows={displayed}
                blocked={!!isStale || query.isFetching}
              />
            )
          }
          focusSearch={focusSearch}
          heading={heading}
          end={rankingActions}
          label="Filter traders on this page"
          placeholder="Search trader or wallet"
          query={term}
          text={filterText}
          change={changeTerm}
          matches={displayed.length}
          source={
            chartOnly
              ? undefined
              : (showLabels) =>
                  showLabels ? (
                    <Segments
                      {...source}
                      className="bg-transparent gap-0.5 p-0"
                      itemClassName={
                        toolbar.option +
                        " data-pressed:shadow-none! data-pressed:before:bg-picked data-pressed:text-primary text-caption! hover:text-primary"
                      }
                      icons={{ board: <Trophy />, buyers: <ScanSearch /> }}
                    />
                  ) : (
                    <ChoiceMenu
                      {...source}
                      returnToTriggerOnly
                      className="me-auto @max-[32rem]:me-0 @max-[22rem]:text-xs bg-transparent border-transparent shadow-none text-caption font-semibold px-1 @max-[24rem]:[&>svg:first-child]:hidden"
                      icon={buyerSource ? <ScanSearch /> : <Trophy />}
                    />
                  )
          }
          actions={
            <>
              <SearchWallet research={research} zone={zone} />
              <Button
                variant="ghost"
                className={
                  toolbar.field +
                  " text-muted-foreground hover:text-foreground aria-expanded:text-primary"
                }
                data-act="ws-budget"
                aria-expanded={!focused && budgetOpen}
                onClick={() => {
                  if (focused) setReading(false)
                  setBudgetOpen(focused || !budgetOpen)
                }}
              >
                <Wallet aria-hidden className="@max-[53rem]:hidden" />{" "}
                <span className="@max-[53rem]:sr-only">Start with a budget</span>
                <span aria-hidden className="@min-[53rem]:hidden">
                  Budget
                </span>
              </Button>
              {changed && !buyerSource && (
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
              {(!buyerSource || (sample && !hasRows)) && (
                <EvidenceSheet board={board} zone={zone} />
              )}
              {!buyerSource && (
                <Button
                  size="icon"
                  variant="ghost"
                  aria-label="Refresh rankings"
                  title="Refresh rankings"
                  disabled={query.isFetching}
                  onClick={() => query.refetch()}
                >
                  <RefreshCw className={query.isFetching ? "animate-spin" : ""} />
                </Button>
              )}
            </>
          }
        />
        {buyerSource && (
          <ResearchPanel
            discovery={discovery}
            modeControl={modeControl}
            advanced={advanced}
            onMode={setMode}
            focus={canFocus ? { active: focused, toggle: () => setReading(!focused) } : undefined}
            filters={
              <TraderFilters
                filter={filter}
                change={onFilter}
                count={(next) => applyFilters(next).length}
              />
            }
            count={displayed.length}
            busy={research.busy}
            board={board}
            columns={detailColumns ?? columns}
            zone={zone}
          />
        )}
        {!buyerSource && (
          <div
            id="controls"
            data-market-tools=""

            className="flex flex-wrap gap-x-3 gap-y-1 items-center mb-1 @max-[46rem]:gap-1"
          >
            <div ref={observeViewControls} className="flex @min-[57rem]:hidden">
              <Segments
                className="flex-1"
                itemClassName="@max-[36rem]:px-2 @max-[36rem]:text-xs"
                label="View"
                disabled={!hasRows}
                options={views}
                value={view}
                onChange={chooseView}
              />
            </div>
            <Button
              className="hidden [@media(max-height:27rem)]:@max-[57rem]:inline-flex text-xs ms-auto px-2"
              variant="outline"
              aria-expanded={filtersOpen}
              onClick={() => setFiltersOpen(!filtersOpen)}
            >
              <SlidersHorizontal aria-hidden />
              {markets[family]}
              {family === "predictions" && category && category !== "overall"
                ? " · " + topics[category as keyof typeof topics]
                : ""}{" "}
              · {periods[period]}
            </Button>
            <div
              className={
                filtersOpen ? "contents" : "contents [@media(max-height:27rem)]:@max-[57rem]:hidden"
              }
            >
              <Segments
                className="@max-[46rem]:flex-auto p-0 bg-transparent gap-x-4 @max-[36rem]:gap-x-1"
                itemClassName="px-1 text-caption @max-[36rem]:text-xs rounded-none border-b-2 border-transparent data-pressed:border-primary data-pressed:text-primary data-pressed:font-semibold data-pressed:bg-transparent data-pressed:shadow-none!"
                label="Market"
                options={markets}
                value={family}
                onChange={market}
              />
              {!buyerSource && !narrow && (
                <div className="ms-auto flex justify-end @max-[22rem]:w-full @max-[22rem]:justify-start">
                  {modeControl}
                </div>
              )}
              <div className="flex flex-wrap justify-end min-w-0 items-center gap-2 @max-[46rem]:basis-full @max-[18rem]:flex-col @max-[18rem]:items-stretch">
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
                  <div
                    {...menuProps}
                    hidden={advanced && !compactSort}
                    className="@max-[18rem]:w-full"
                  >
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
            </div>
          </div>
        )}
        <div id="applied">
          {" "}
          {!focused &&
            budgetOpen &&
            (!buyerSource && family === "predictions" ? (
              <BudgetSearch
                visit={budgetVisit}
                key={[category, period, sort].join("/")}
                scope={research.scope}
                zone={zone}
                research={research}
                build={build}
              />
            ) : (
              <Button
                variant="outline"
                onClick={() => {
                  changeSource(false)
                  market("predictions")
                }}
              >
                Use the Predictions leaderboard
              </Button>
            ))}
          {unavailable && (
            <div
              className="mb-2 flex flex-wrap items-center gap-x-3 gap-y-1 text-caption text-muted-foreground"
              role="status"
            >
              <strong className="text-foreground">No recorded copies for these buyers</strong>
              {unavailable.capacity > 0 && (
                <span>Replay batch full for {unavailable.capacity}. Check a later sample.</span>
              )}
              {unavailable.unrecorded > 0 && (
                <span>
                  {unavailable.unrecorded} without a recording. Run an independent replay.
                </span>
              )}
              <span>See Copy results for each wallet.</span>
            </div>
          )}
          {sample && (hasRows ? <AppliedFilters filter={filter} change={onFilter} /> : review)}
          <div
            hidden={buyerSource}
            className="mb-2 flex flex-wrap items-center gap-x-3 text-xs text-muted-foreground @max-[26rem]:text-xs [@media(max-height:27rem)]:text-xs"
            role="status"
          >
            {board ? (
              <>
                {board.coverage.startsWith("Synthetic sample") && (
                  <strong className="text-foreground">Synthetic sample</strong>
                )}
                <span className="inline-flex items-center gap-1.5">
                  <Database className="size-4 @max-[36rem]:hidden" />
                  {board.source}
                </span>
                <span>
                  {query.isFetching ? "Refreshing" : isStale ? "Last observed" : "Observed"}{" "}
                  <time dateTime={board.observed_at}>
                    {observationTime(board.observed_at, zone)}
                  </time>
                </span>
                {differences && active ? (
                  <span className="ms-auto">
                    Differences from{" "}
                    <strong className="text-foreground">
                      <bdi>{traderIdentities(board.rows).name(active)}</bdi>
                    </strong>{" "}
                    · Select another row to change the reference.
                  </span>
                ) : (
                  <span className="ms-auto @max-[46rem]:hidden">
                    Bars compare values on this page.
                  </span>
                )}
              </>
            ) : query.isPending ? (
              "Loading rankings…"
            ) : (
              "Rankings unavailable"
            )}
          </div>
        </div>
        <div id="shortlist" hidden={!hidden}>
          {" "}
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
        </div>
        <div
          id="results"
          role="region"
          aria-label="Trader leaderboard"
          className={focused ? "flex flex-col flex-1 min-h-0" : undefined}
          tabIndex={-1}
        >
          {" "}
          {research.pending.map((item) => (
            <Alert key={item.data.family + item.data.address}>
              <span className="wrap-anywhere">
                {item.conflict ? "Conflict. " : ""}Save unconfirmed for {item.data.family} ·{" "}
                {item.data.address}. An earlier request may still complete.
              </span>
              <Button
                variant="outline"
                disabled={research.busy}
                onClick={() => research.check(item)}
              >
                Check saved research
              </Button>
              {item.retry && !research.existing(item.data.address, item.data.family) && (
                <Button
                  variant="outline"
                  disabled={research.busy}
                  onClick={() => research.retry(item)}
                >
                  Retry identical bookmark
                </Button>
              )}
            </Alert>
          ))}
          {freshness}
          {missing}
          {!buyerSource && query.isPending && <Loading />}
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
                <Button
                  variant="outline"
                  disabled={query.isFetching}
                  onClick={() => query.refetch()}
                >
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
              <div
                className={
                  focused && displayed.length
                    ? "flex-1 min-h-48 min-w-0"
                    : sample || chartOnly || (panelHidden && !narrow)
                      ? "grid min-w-0"
                      : boardLayout
                }
              >
                <div
                  hidden={chartOnly || (narrow && view === "chart")}
                  className={focused && displayed.length ? "h-full" : undefined}
                >
                  <Rankings
                    contained={focused && !!displayed.length}
                    focusMetric={focusMetric}
                    setFocusMetric={setFocusMetric}
                    overview={!advanced}
                    featured={advanced && columns.question === "overview"}
                    filtered={
                      !!term.trim() ||
                      filter.kind !== "all" ||
                      filter.starred ||
                      Object.values(filter.bounds).some(Boolean)
                    }
                    layout={layout}
                    favorites={{
                      stars,
                      star,
                      onlyStarred: filter.starred,
                      toggleStarred: () =>
                        onFilter((current) => ({ ...current, starred: !current.starred })),
                    }}
                    holdDifferences={!!isStale || query.isFetching}
                    benchmark={differences && !sample ? active : undefined}
                    displayed={displayed}
                    sortPage={columns.sortPage}
                    clearSort={columns.clearSort}
                    compatible={columns.pair.compatible}
                    results={sample ? columns.results : undefined}
                    gesture={activation("table")}
                    board={board}
                    selection={comparison}
                    active={
                      (sample && panel !== "trader") ||
                      (preview && !panelHidden) ||
                      (!sample && panelHidden && !narrow && !differences)
                        ? undefined
                        : active?.address
                    }
                    inspect={(row, trigger, metric) => {
                      closePreview()
                      if (!narrow && !sample) setHidePanel(false)
                      inspect(row, trigger, metric)
                    }}
                    sortBy={sortBy}
                    observeSort={observeSort}
                  />
                  {term.trim() && displayed.length === 0 && (
                    <Empty>
                      <EmptyHeader>
                        <EmptyTitle>No matching traders on this page</EmptyTitle>
                        <EmptyDescription>
                          Check the name or address, or use Find a trader to search public profiles.
                        </EmptyDescription>
                      </EmptyHeader>
                      <Button
                        variant="outline"
                        onClick={() => {
                          changeTerm("")
                          onFilter(unrestricted)
                          focusSearch.current?.()
                        }}
                      >
                        Show all traders
                      </Button>
                    </Empty>
                  )}
                  {displayed.length === 0 && (sample || filter.starred) && !term.trim() && (
                    <Empty>
                      <EmptyHeader>
                        <EmptyTitle>
                          {onlyStarred
                            ? "No starred traders on this page"
                            : "No matches on this page"}
                        </EmptyTitle>
                        {onlyStarred && (
                          <EmptyDescription>
                            Use a star to keep a trader handy in this tab.
                          </EmptyDescription>
                        )}
                      </EmptyHeader>
                      <Button
                        variant="outline"
                        onClick={() => {
                          onFilter(unrestricted)
                          focusSearch.current?.()
                        }}
                      >
                        Clear filter
                      </Button>
                    </Empty>
                  )}
                  {paging.cycle && <Alert>The next page repeats. Return to the first page.</Alert>}
                  <div
                    hidden={focused}
                    className="mt-4 px-1 text-caption text-muted-foreground wrap-anywhere"
                  >
                    {sample && (
                      <p>
                        {board.source} · All-time ranking {observationTime(board.observed_at, zone)}{" "}
                        · Sample order does not indicate skill. Dashes mark unavailable values.
                      </p>
                    )}
                    <span>{board.coverage}</span>
                  </div>
                  {!focused && startBudget && startWallet && (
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

                {!sample && (
                  <aside
                    className={
                      !detailsVisible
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
                    {active && (matchingActive || chartOnly) ? (
                      <Card
                        hidden={preview}
                        className="p-3.5 @container border-x-0 border-b-0 rounded-none bg-transparent shadow-none @min-[57rem]:border-s @min-[57rem]:pe-0"
                      >
                        <h2 className="sr-only">Inspected trader</h2>
                        <TraderDetails
                          timing={<TraderTiming leader={active.address} />}
                          chartFirst={narrow && view === "chart"}
                          findInBuyers={panel === "trader" ? undefined : findInBuyers}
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
                          {(chartOnly || !narrow || view === "chart") && (
                            <PlotBoundary returnToList={showList}>
                              <Suspense fallback={<Skeleton className="h-80" />}>
                                <RankChart
                                  visible={detailsVisible && !preview}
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
                )}
              </div>
            </>
          )}
        </div>
        {board && hasRows ? (
          <RankingFooter
            footer={footer}
            countShown={displayed.length}
            zone={zone}
            duration={sample ? copyDuration(board, columns.results) : undefined}
            notes={
              sample && (
                <>
                  {review}
                  <EvidenceSheet board={board} zone={zone} />
                </>
              )
            }
            board={board}
            paging={paging}
            cursor={cursor}
            compare={compareBelow && compareAction}
          />
        ) : (
          <footer id="foot" hidden />
        )}
      </div>
      {board && (
        <Sheet open={panel !== null && !pendingGroup} onOpenChange={close}>
          <SheetContent
            className={
              panel === "compare"
                ? fullComparison
                  ? "w-full gap-3"
                  : "w-full gap-3 max-[639px]:gap-1 max-[639px]:p-3 max-[420px]:p-3 " +
                    (rows.length === 0 ? "max-w-[30rem]" : "max-w-[68rem]")
                : "w-full max-w-[32rem] gap-2 sm:p-6 sm:pt-3 pt-3"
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
            {panel === "compare" && unavailableGroup ? (
              <>
                <SheetHeader>
                  <SheetTitle id="comparison-title" tabIndex={-1}>
                    Comparison unavailable
                  </SheetTitle>
                  <SheetDescription>
                    The observation has changed or could not be verified. Your current picks are
                    unchanged.
                  </SheetDescription>
                </SheetHeader>
                <Button variant="outline" onClick={openLibrary}>
                  Return to comparisons
                </Button>
                <Button onClick={() => reportUnavailable(false)}>Review current picks</Button>
              </>
            ) : panel === "compare" ? (
              <Comparison
                displayed={displayed}
                summary={summary!}
                columns={detailColumns}
                saveAction={
                  comparison.rows.length >= 2 && (
                    <Button
                      variant="outline"
                      aria-label="Save to library"
                      className="px-3"
                      disabled={
                        !!isStale ||
                        awaitingBoard ||
                        !!board.stale ||
                        !summary?.shared ||
                        comparison.earlier ||
                        comparison.earlierSample ||
                        comparison.picks.some(
                          (pick) => pick.board.stale || pick.board.sort !== board.sort
                        )
                      }
                      onClick={() => {
                        const group = comparisonGroup(
                          comparison.picks,
                          { ...marketScope(family, period, sort, category ?? undefined), cursor },
                          buyerSource ? observation.savedWindow : undefined,
                          summary?.days ? observation.options : { plot: "copy", omit: false }
                        )
                        if (!restorePicks(group, board)) {
                          reportUnavailable(true)
                          return
                        }
                        saveComparison({
                          key: group.key,
                          title: group.title,
                          detail: group.detail,
                          url: group.url,
                          restore: () => requestGroup(group),
                        })
                        openLibrary()
                      }}
                    >
                      <span>
                        Save<span className="@max-[22rem]:hidden"> to library</span>
                      </span>
                    </Button>
                  )
                }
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
                      ...researchPick(row.address, evidenceSource(board, row.address)),
                      name: row.name,
                    })),
                  })
                }}
              />
            ) : (
              <>
                {active && (
                  <InspectionSteps
                    gesture={activation("sheet")}
                    rows={displayed}
                    row={active}
                    step={step}
                    close={close}
                  />
                )}
                {!active && <SheetTitle>Trader details</SheetTitle>}
                {freshness}
                {active ? (
                  <TraderDetails
                    timing={<TraderTiming leader={active.address} />}
                    columns={detailColumns}
                    metric={inspectedMetric}
                    source={
                      <SheetHeader className="gap-0 pe-0">
                        <SheetTitle className="sr-only">Trader details</SheetTitle>
                        <SheetDescription className="text-xs leading-relaxed">
                          {sample ? "Predictions" : rankingLabel(board)} · {inspectedSource?.source}
                          <br />
                          Observed{" "}
                          {observationTime(
                            inspectedSource?.observed_at ?? board.observed_at,
                            zone,
                            true
                          )}
                          {!sample && " · " + providerTime(board.provider_at, zone)}
                        </SheetDescription>
                      </SheetHeader>
                    }
                    findInBuyers={findInBuyers}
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
