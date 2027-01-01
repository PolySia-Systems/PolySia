import { ReadingCursor, readingAt } from "@/financial/reading-cursor"
import { differenceText, trySignedScale } from "@/domain/amounts"
import { ChoiceMenu } from "@/components/controls"
import { ArrowDown, ArrowDownUp, ChevronRight, GitCompareArrows, Plus, Star } from "lucide-react"
import { maximum, ReadingValue, ValueBar } from "@/financial/reading"
import type { Activation } from "../state/use-rankings"
import { Label } from "@/components/ui/label"
import { Button } from "@/components/ui/button"
import type { Selection } from "../state/comparison"
import {
  createContext,
  memo,
  useContext,
  useMemo,
  useRef,
  useCallback,
  useState,
  type CSSProperties,
} from "react"
import {
  fields,
  ids,
  observeRows,
  trendLabel,
  orderHeld,
  priorityPlaces,
  size,
  visible,
  type FieldId,
  type TableLayout,
  type OutcomesByWallet,
} from "../model/columns"
import {
  createColumnHelper,
  FlexRender,
  rowSelectionFeature,
  columnVisibilityFeature,
  columnOrderingFeature,
  columnPinningFeature,
  columnSizingFeature,
  tableFeatures,
  useTable,
} from "@tanstack/react-table"
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table"
import { Checkbox } from "@/components/ui/checkbox"
import { Identity } from "@/financial/identity"
import { columnScale, MetricValue } from "@/financial/values"
import {
  presentation,
  metricOptions,
  rankedMetrics,
  traderIdentities,
  metrics,
  type Board,
  type Trader,
  type Metric,
} from "@/features/discovery/model/markets"

// Short labels are only for the grid. Inspection and assistive technology
// use the same full definitions as the layout editor.
const headings: Record<FieldId, [string, number]> = {
  wallet: ["Trader", 196],
  priority: ["Priority", 62],
  daily_copy: ["Daily · 14D", 78],
  realized: ["Lifetime", 81],
  leader_curve: ["Trend", 86],
  copy_net: ["Copy PnL", 69],
  copy_wins: ["Win rate", 62],
  profit_gap: ["Gap", 60],
  profit_factor: ["Factor", 55],
  active_days: ["Days", 53],
  recent_net: ["Rec. PnL", 68],
  recent_wins: ["Rec. wins", 61],
  recent_gap: ["Rec. gap", 61],
  markets: ["Markets", 61],
  turnover_return: ["PnL / vol.", 66],
  average_buy: ["Avg. buy", 79],
  opposite_inventory: ["2-sided", 61],
}

// Stable relative widths keep adjacent plots aligned with their PnL and
// leave enough room for a marked wallet, star and local priority place.
const overviewWidths: Partial<Record<FieldId, number>> = {
  wallet: 210,
  priority: 72,
  realized: 90,
  leader_curve: 105,
  copy_net: 88,
  daily_copy: 88,
  copy_wins: 78,
  profit_gap: 65,
  profit_factor: 65,
  markets: 67,
  active_days: 56,
  turnover_return: 73,
}

function metricLabel(field: FieldId) {
  const definition = fields[field][2]
  const short = headings[field][0]
  if (definition.endsWith("USDC")) return short + " · USDC"
  if (definition.endsWith("USD")) return short + " · USD sim."
  return short
}

// Compact wide research layouts before allowing horizontal scroll. Manual sizing wins.
const laptopWidths: Record<FieldId, number> = {
  wallet: 173,
  priority: 56,
  daily_copy: 70,
  realized: 73,
  leader_curve: 72,
  copy_net: 64,
  copy_wins: 57,
  profit_gap: 53,
  profit_factor: 51,
  active_days: 48,
  recent_net: 63,
  recent_wins: 59,
  recent_gap: 55,
  markets: 54,
  turnover_return: 57,
  average_buy: 61,
  opposite_inventory: 54,
}

const columnLayout: Record<string, string> = {
  pick: "w-[3.375rem] p-0 @max-[43rem]:w-target @max-[18rem]:row-span-2",
  rank: "text-center w-[3.25rem] p-0 wrap-anywhere text-muted-foreground @max-[43rem]:w-10 @max-[36rem]:w-8 @max-[36rem]:text-xs @max-[18rem]:w-auto @max-[18rem]:text-start",
  name: "@max-[36rem]:px-1 @max-[18rem]:col-start-2 @max-[18rem]:px-0",
  primary:
    "w-[22%] @min-[64rem]:w-[calc(50%-17rem)] text-end @max-[36rem]:font-semibold @max-[47rem]:w-[10.25rem] @max-[36rem]:w-[39%] @max-[24rem]:w-[9.875rem] @max-[22rem]:w-[9rem] @max-[36rem]:ps-0.5 @max-[36rem]:pe-2.5 @max-[18rem]:col-span-full @max-[18rem]:w-auto @max-[18rem]:px-0 @max-[18rem]:text-start",
  secondary: "w-[22%] @min-[64rem]:w-[calc(50%-17rem)] text-end @max-[36rem]:hidden",
  detail:
    "w-10 text-muted-foreground @max-[43rem]:w-7 @max-[43rem]:px-0 @max-[36rem]:hidden group-data-[current=true]:text-primary",
}
const features = tableFeatures({
  rowSelectionFeature,
  columnVisibilityFeature,
  columnOrderingFeature,
  columnPinningFeature,
  columnSizingFeature,
})
const column = createColumnHelper<typeof features, Trader>()

type Props = {
  displayed?: Trader[]
  focusMetric?: { view: string; field: FieldId }
  setFocusMetric?: (choice: { view: string; field: FieldId }) => void
  holdDifferences?: boolean
  benchmark?: Trader
  overview?: boolean
  featured?: boolean
  filtered?: boolean
  contained?: boolean
  favorites?: {
    stars: ReadonlySet<string>
    star: (address: string, label?: string) => void
    onlyStarred: boolean
    toggleStarred: () => void
  }
  clearSort?: () => void
  sortPage?: (key: FieldId, descending?: boolean) => void
  layout?: TableLayout
  results?: OutcomesByWallet
  compatible?: boolean
  gesture: Activation
  board: Board
  selection: Selection
  active?: string
  inspect: (row: Trader, trigger: HTMLButtonElement, metric?: FieldId) => void
  sortBy: (metric: Metric) => void
  observeSort?: (element: HTMLButtonElement) => () => void
}

// Keep renderer identities stable when new evidence arrives or the host reflows.
// Context supplies current callbacks and evidence without remounting the controls.
const RankingContext = createContext<
  | (Props & {
      wallets: ReturnType<typeof traderIdentities>
      read: ReturnType<typeof observeRows>
      places?: Map<string, number>
      priority?: FieldId
      gridFields?: FieldId[]
      dense: boolean
    })
  | null
>(null)
function useRanking() {
  const value = useContext(RankingContext)
  if (!value) throw Error("Ranking controls need a board")
  return value
}
function heading(metric: Metric) {
  function MetricHeading() {
    const { board, sortBy, observeSort } = useRanking()
    if (board.discovery) return <>Events or all-time PnL · USDC</>
    const current = board.sort === metric
    return (
      <Button
        id={"rank-by-" + metric}
        ref={observeSort}
        variant="sort"
        size="plain"
        className="ms-auto text-xs font-medium aria-disabled:bg-transparent! hover:underline underline-offset-4"
        aria-disabled={current}
        onClick={() => {
          if (!current) sortBy(metric)
        }}
      >
        <span className="sr-only">Rank by</span>
        <span>
          {metrics[metric]}{" "}
          <small className="font-normal text-muted-foreground text-xs @max-[43rem]:block">
            {board.definitions[metric].unit}
          </small>
        </span>
        {current ? <ArrowDown size={15} /> : <ArrowDownUp size={14} />}
      </Button>
    )
  }

  return MetricHeading
}
function RelativeValue({ row, metric }: { row: Trader; metric: Metric }) {
  const { benchmark, board, holdDifferences } = useRanking()
  if (!benchmark || board.stale || holdDifferences) return <>—</>
  if (row.address === benchmark.address)
    return <span className="text-caption text-primary">Reference</span>
  const value = trySignedScale(row[metric]),
    base = trySignedScale(benchmark[metric])
  if (value === undefined || base === undefined) return <>—</>
  const difference = value - base
  return <MetricValue value={differenceText(difference)} kind="change" />
}

// Source ranks and page-local priority places use separate labels and data.
function Rank({ rank }: { rank: Trader["rank"] }) {
  if (!rank || rank > 3) return <>{rank ?? "—"}</>
  return (
    <span
      className={
        "relative inline-grid h-6 w-8 place-items-center text-xs font-semibold " +
        (rank === 1
          ? "text-warning"
          : rank === 2
            ? "text-body"
            : "text-[color-mix(in_srgb,var(--warning)_65%,var(--loss))]")
      }
    >
      {rank}
      <svg viewBox="0 0 34 24" className="absolute inset-0 size-full" aria-hidden>
        {[false, true].map((mirror) => (
          <path
            key={String(mirror)}
            transform={mirror ? "translate(34 0) scale(-1 1)" : undefined}
            fill="currentColor"
            d="M4 10Q1 8 4 3Q6 7 4 10M5 15Q0 14 1 9Q5 11 5 15M8 19Q3 19 2 15Q7 15 8 19M13 21Q8 24 6 20Q10 19 13 21M6 14Q4 10 8 8Q9 11 6 14M9 18Q6 14 10 13Q11 16 9 18"
          />
        ))}
      </svg>
    </span>
  )
}

function Pick({
  row,
}: {
  row: { id: string; original: Trader; getCanSelect: () => boolean; getIsSelected: () => boolean }
}) {
  const {
    selection: { toggle, toggleLabel },
    wallets,
  } = useRanking()
  const disabled = !row.getCanSelect()
  const label = toggleLabel(row.id)
  return (
    <Label
      className="relative z-10 flex min-h-target min-w-target items-center justify-center cursor-pointer"
      title={label}
    >
      <Checkbox
        uncheckedIcon={!disabled ? <Plus className="size-3.5" /> : undefined}
        className="size-[1.625rem] rounded-control border-border text-muted-foreground bg-transparent dark:bg-transparent group-hover:text-primary group-hover:border-primary data-checked:bg-primary dark:data-checked:bg-primary data-checked:text-primary-foreground group-hover:data-checked:text-primary-foreground"
        checked={row.getIsSelected()}
        disabled={disabled}
        aria-label={"Compare " + wallets.name(row.original)}
        aria-description={disabled ? label : undefined}
        onCheckedChange={() => toggle(row.id)}
      />
    </Label>
  )
}
function Inspect({ row }: { row: { original: Trader } }) {
  const {
    inspect,
    wallets,
    board,
    gesture,
    layout,
    priority,
    places,
    read,
    favorites,
    overview,
    gridFields,
    featured,
  } = useRanking()
  const lead = priority
  // Use one score per identity. Preserve a personal layout's explicit order.
  const promoteScore = gridFields?.[0] === "priority"
  const showScore =
    promoteScore ||
    (overview && lead && lead !== "priority" && layout && !layout.hidden.includes("priority"))
  const visibleDetails = promoteScore ? gridFields?.slice(1) : gridFields
  // A rank-only row can have lifetime earnings with no history series.
  // Show the actual amount with its own label, never a synthesized plot.
  const details = visibleDetails?.map((id) =>
    featured &&
    promoteScore &&
    id === "leader_curve" &&
    layout?.sort !== "leader_curve" &&
    !visibleDetails.includes("realized") &&
    !read(row.original, id).series?.length &&
    read(row.original, "realized").value !== undefined
      ? "realized"
      : id
  )
  const chart =
    lead === "copy_net" ? "daily_copy" : lead === "realized" ? "leader_curve" : undefined
  const pairedWin =
    lead === "copy_net" ? "copy_wins" : lead === "recent_net" ? "recent_wins" : undefined
  const supporting =
    layout && pairedWin && visible(layout).includes(pairedWin)
      ? read(row.original, pairedWin)
      : undefined
  const spark = layout && chart && !layout.hidden.includes(chart) && read(row.original, chart)
  const buyer = board.discovery?.buyers.find((r) => r.address === row.original.address)
  const rankOnly = board.discovery && !buyer && !places && row.original.rank != null
  const pressed = useRef<{ board: Board; metric?: FieldId } | null>(null)
  return (
    <>
      <div className="flex items-center min-w-0">
        {favorites && (
          <Button
            size="icon"
            variant="plain"
            aria-pressed={favorites.stars.has(row.original.address)}
            aria-label={"Star " + wallets.name(row.original)}
            title="Star in this tab"
            className="relative group/star z-10 order-first text-muted-foreground hover:text-warning aria-pressed:text-warning aria-pressed:[&>svg]:fill-current"
            onClick={() => favorites.star(row.original.address, wallets.name(row.original))}
          >
            <Star className="size-4 motion-safe:transition-transform motion-safe:group-active/star:scale-75" />
          </Button>
        )}
        <Button
          id={"inspect-" + row.original.address}
          aria-keyshortcuts={layout ? "ArrowLeft ArrowRight" : undefined}
          variant="plain"
          size="plain"
          className={
            "flex items-center gap-1 min-h-target min-w-0 flex-1 justify-start text-start active:translate-none! after:absolute after:inset-0 @max-[24rem]:flex-wrap group-hover:[&_b]:text-primary " +
            (layout ? "py-1 font-normal" : "")
          }
          onPointerDown={(event) => {
            const tr = event.currentTarget.closest("tr")
            const id = layout && tr && readingAt(tr, event.clientX, event.clientY)?.dataset.reading
            pressed.current = { board, metric: ids.find((field) => field === id) }
          }}
          onPointerCancel={() => {
            pressed.current = null
          }}
          onClick={(event) => {
            if (!event.detail || pressed.current?.board === board) {
              gesture.clearFeedback()
              inspect(
                row.original,
                event.currentTarget,
                event.detail ? pressed.current?.metric : priority
              )
            } else if (pressed.current) gesture.reject(row.original.address)
            pressed.current = null
          }}
        >
          <span className="sr-only">Inspect</span>
          {rankOnly && (
            <span
              className="shrink-0 text-center text-xs tabular-nums text-muted-foreground"
              title="Rank only · Leaderboard"
              aria-hidden
            >
              #{row.original.rank}
            </span>
          )}
          {places && (
            <span
              aria-hidden
              className="w-8 shrink-0 text-center text-xs tabular-nums text-muted-foreground"
            >
              <Rank rank={places.get(row.original.address) ?? null} />
            </span>
          )}
          <span className="min-w-0 flex-1">
            {layout?.hidden.includes("wallet") ? (
              <bdi className="wrap-anywhere">{wallets.short(row.original.address)}</bdi>
            ) : (
              <Identity
                row={row.original}
                compact
                wallets={wallets}
                showMark={!!gridFields || !layout}
              />
            )}
            {places?.has(row.original.address) && (
              <span className="sr-only">
                {" "}
                · Priority place {places.get(row.original.address)} on this page
              </span>
            )}
            {board.discovery && (
              <small
                className={
                  !rankOnly &&
                  (!buyer || buyer.unattributed_buy_at || (priority && !overview && !supporting))
                    ? "block text-xs font-normal text-muted-foreground"
                    : "sr-only"
                }
              >
                {buyer ? (
                  <>
                    {buyer.events} {buyer.events === 1 ? "event" : "events"}
                    <span className="sr-only"> · Event buyer · Rank unchecked</span>
                    {buyer.unattributed_buy_at && " · Incomplete event data"}
                  </>
                ) : (
                  "Rank only · #" + row.original.rank
                )}
              </small>
            )}
          </span>
          {showScore && (
            <span className="flex items-center justify-end gap-2 shrink-0">
              <span className="sr-only">Priority</span>
              <ReadingValue id="priority" dense result={read(row.original, "priority")} />
            </span>
          )}
          {spark && spark.series && chart && (
            <span className="w-[19%] shrink-0 @max-[22rem]:hidden self-center">
              <span className="sr-only">{chart === "daily_copy" ? "14 days" : "Trend"}</span>
              <ReadingValue id={chart} dense result={spark} />
            </span>
          )}
          {lead && (
            <span className="text-end min-w-0 shrink-0 wrap-anywhere w-[31%] @max-[22rem]:w-[38%]">
              <span className="sr-only @max-[18rem]:not-sr-only @max-[18rem]:block text-muted-foreground text-xs font-normal">
                {fields[lead][0]}
              </span>
              <ReadingValue id={lead} dense result={read(row.original, lead)} />
              {supporting && pairedWin && (
                <span className="flex items-center justify-end gap-1 text-muted-foreground text-xs leading-tight flex-wrap">
                  <span>{pairedWin === "copy_wins" ? "Win" : "Recent win"}</span>
                  <ReadingValue id={pairedWin} result={supporting} dense supporting />
                </span>
              )}
            </span>
          )}
        </Button>
      </div>
      {details && details.length > 0 && (
        <span className="grid grid-cols-3 @min-[18.5rem]:grid-cols-4 @max-[18rem]:grid-cols-2 gap-y-2 gap-x-2.5 -me-target @max-[18rem]:me-0 px-1 pb-2 pt-1 @max-[25rem]:gap-x-1.5 @max-[25rem]:pt-0.5 @max-[25rem]:[&_[data-plot]>svg]:h-6 @max-[22rem]:gap-y-1.5 @max-[22rem]:[&_[data-reading]]:leading-tight @max-[22rem]:[&_[data-value-bar]]:hidden">
          {details.map((id) => (
            <span
              key={id}
              className={
                "grid min-w-0 content-start gap-0.5 text-caption @max-[22rem]:gap-0 " +
                (centered.has(id) ? "text-center" : "text-end") +
                " first:text-start @min-[18.5rem]:[&:nth-child(4n+1)]:text-start @max-[22rem]:text-xs"
              }
            >
              <span
                title={fields[id][0]}
                className="text-[0.6875rem] leading-tight font-medium text-muted-foreground"
              >
                <span aria-hidden>{id === "leader_curve" ? "PnL trend" : headings[id][0]}</span>
                <span className="sr-only">{fields[id][0]}</span>
              </span>
              <ReadingValue id={id} result={read(row.original, id)} dense />
            </span>
          ))}
        </span>
      )}
      {gesture.feedback && gesture.address === row.original.address && (
        <span role="status" className="text-warning text-caption wrap-anywhere">
          {gesture.feedback}
        </span>
      )}
    </>
  )
}
// Secondary measures share a quieter text weight across presets and custom orders.
const supportingFields = new Set<FieldId>([
  "profit_gap",
  "profit_factor",
  "active_days",
  "recent_net",
  "recent_wins",
  "recent_gap",
  "markets",
  "turnover_return",
  "average_buy",
  "opposite_inventory",
])
function measure(id: FieldId) {
  return function Reading({ row }: { row: { original: Trader } }) {
    const { read, dense } = useRanking()
    return (
      <ReadingValue
        id={id}
        result={read(row.original, id)}
        dense={dense}
        supporting={dense && supportingFields.has(id)}
      />
    )
  }
}
// Both layouts must offer a way back to any eligible page order.
function PageOrder({ headingVisible }: { headingVisible: boolean }) {
  const { board, layout, results, compatible, sortPage, clearSort, read } = useRanking()
  const key = layout?.sort
  const choices: Record<string, string> = { none: "Original order" }
  const actions = new Map<string, () => void>()
  for (const id of ids) {
    if (
      id === "wallet" ||
      orderHeld(board, id, results, compatible) ||
      board.rows.filter((row) => read(row, id).value !== undefined).length < 2
    )
      continue
    for (const descending of [true, false]) {
      const option = id + (descending ? "-desc" : "-asc")
      choices[option] = fields[id][0] + (descending ? " · High to low" : " · Low to high")
      actions.set(option, () => sortPage?.(id, descending))
    }
  }
  const picked = key ? key + (layout.descending ? "-desc" : "-asc") : "none"
  const active = !!key && !!choices[picked]
  const showKey = active && !headingVisible
  return (
    <ChoiceMenu<string>
      label="Sort this page"
      options={choices}
      selectedLabel={showKey ? headings[key][0] + (layout.descending ? " ↓" : " ↑") : "Sort"}
      className={
        "max-w-full w-fit justify-self-end border-0 shadow-none px-0! py-1 bg-transparent gap-0.5 text-xs! font-medium " +
        (showKey ? "text-primary [&>svg:last-child]:hidden" : "text-muted-foreground")
      }
      value={active ? picked : "none"}
      onChange={(value) => {
        if (value === "none") clearSort?.()
        else actions.get(value)?.()
      }}
    />
  )
}

// Center scores and plots. Align counts and amounts to the reading edge.
const centered = new Set<FieldId>(["priority", "leader_curve", "daily_copy"])

function fieldTitle(id: FieldId) {
  return function Title() {
    const { dense, board, results, compatible, layout, sortPage, read, displayed } = useRanking()
    const title =
      dense && id === "leader_curve"
        ? trendLabel(displayed ?? board.rows, read)
        : dense
          ? headings[id][0]
          : fields[id][0]
    const active = layout?.sort === id
    const eligible =
      !orderHeld(board, id, results, compatible) &&
      board.rows.filter((r) => read(r, id).value !== undefined).length > 1
    if (eligible && sortPage)
      return (
        <Button
          variant="sort"
          size="plain"
          className={
            "ms-auto w-full text-xs hover:underline underline-offset-4 gap-0.5 font-medium " +
            (centered.has(id) ? "justify-center text-center " : "") +
            (active ? "text-primary" : "text-muted-foreground")
          }
          title={fields[id][0] + " · " + fields[id][2] + " · Sort this page"}
          aria-label={
            "Sort this page by " +
            fields[id][0] +
            (dense && !fields[id][0].toLowerCase().includes(title.toLowerCase())
              ? " · " + title
              : "")
          }
          onClick={() => sortPage(id)}
        >
          {title}
          {active && <span aria-hidden>{layout?.descending ? "↓" : "↑"}</span>}
        </Button>
      )
    return (
      <span className="text-muted-foreground" title={fields[id][0] + " · " + fields[id][2]}>
        {title}
      </span>
    )
  }
}
const measures = ids
  .filter((id) => id !== "wallet")
  .map((id) => column.display({ id, header: fieldTitle(id), cell: measure(id) }))

function presentationState(
  layout: TableLayout | undefined,
  room: number,
  rem: number,
  overview = false,
  tablet = false
) {
  const selected = layout ? visible(layout).filter((k) => k !== "wallet") : []
  // The preset keeps its full state. Only the displayed columns change at tablet width.
  const projected =
    tablet &&
    overview &&
    room >= rem * 38 &&
    room < rem * 57 &&
    layout &&
    !Object.keys(layout.widths).length &&
    (!layout.pinned || layout.pinned === "wallet")
  const core: FieldId[] = ["priority", "realized", "leader_curve", "copy_net", "copy_wins"]
  const order =
    projected && selected.length > core.length && selected.some((k) => k === "copy_net")
      ? selected.filter(
          (k) => core.includes(k) || k === layout.sort || (k === "daily_copy" && room >= rem * 47)
        )
      : selected
  const narrow =
    (!projected && room < rem * (overview && order.length >= 6 ? 57 : overview ? 44 : 36)) ||
    (!!layout && !!layout.widths.wallet && room < layout.widths.wallet + rem * 14)
  const dense = !!layout && (order.length >= 9 || !!projected) && !narrow
  // The standard projection pairs each result with its plot. Allocate room
  // for those pairs before widening counts. A custom layout always keeps its
  // explicit sizes and every selected field, including during local scrolling.
  const laptop = dense && order.length >= 13 && room < rem * 81.5
  const overviewWidth = (k: FieldId) => {
    const base = overviewWidths[k] ?? headings[k][1]
    return room < rem * 70 && k !== "wallet" ? Math.max(headings[k][1], base - 8) : base
  }
  const pixels = (k: FieldId) =>
    layout?.widths[k] ??
    (overview
      ? Math.ceil((overviewWidth(k) * rem) / 16)
      : dense
        ? Math.ceil(((laptop ? laptopWidths[k] : headings[k][1]) * rem) / 16)
        : size(layout!, k))
  const fixed: Record<string, number> = {
    pick:
      dense || narrow || overview ? Math.max(44, Math.ceil(rem * 2.75)) : Math.ceil(rem * 3.375),
    name: layout && !layout.hidden.includes("wallet") ? pixels("wallet") : 148,
  }
  const pin = layout?.pinned
  const anchored =
    layout &&
    pin &&
    pin !== "wallet" &&
    order.includes(pin) &&
    room > fixed.pick + fixed.name + pixels(pin) + rem * 11
      ? pin
      : null
  const columnVisibility: Record<string, boolean> = { rank: !layout, detail: !layout }
  if (layout)
    for (const id of layout.order) {
      if (id === "wallet") continue
      columnVisibility[id] = order.includes(id) && !narrow
      if (columnVisibility[id]) fixed[id] = pixels(id)
    }
  const width = Object.values(fixed).reduce((a, b) => a + b, 0)
  const shift = layout && !narrow && width > room
  // Keep the comparison action at the reading edge. When the table
  // scrolls sideways, pin it beside the identity so it stays reachable.
  const start =
    layout && !narrow ? [...(shift ? ["pick"] : []), "name", ...(anchored ? [anchored] : [])] : []
  const style = (id: string): CSSProperties | undefined => {
    if (!layout) return
    if (narrow) return id === "pick" ? { width: fixed.pick } : undefined
    const offset = start.indexOf(id)
    return {
      width: fixed[id],
      ...(shift && offset >= 0
        ? {
            position: "sticky",
            zIndex: offset === 0 ? 3 : 2,
            insetInlineStart: start.slice(0, offset).reduce((sum, key) => sum + fixed[key], 0),
          }
        : {}),
    }
  }
  return {
    style,
    dense,
    laptop,
    shift,
    inset: shift ? start.reduce((sum, key) => sum + fixed[key], 0) : 0,
    start,
    width,
    anchored,
    measures: narrow ? order : [],
    narrow,
    columnVisibility,
    columnOrder: layout ? ["name", ...order, "pick"] : [],
    columnPinning: { start, end: [] },
    columnSizing: layout ? fixed : {},
  }
}
export const Rankings = memo(function Rankings(props: Props) {
  const { board, selection, active, layout, benchmark } = props
  const [[room, rem, viewport], setRoom] = useState([0, 16, 0])
  const [surface, setSurface] = useState<HTMLTableElement | null>(null)
  const measureHost = useCallback((el: HTMLTableElement) => {
    setSurface(el)
    const host = el.parentElement!
    const scan = () =>
      setRoom([
        host.clientWidth,
        parseFloat(getComputedStyle(document.documentElement).fontSize),
        window.innerWidth,
      ])
    const observer = new ResizeObserver(scan)
    observer.observe(host)
    observer.observe(el)
    scan()
    return () => {
      observer.disconnect()
      setSurface(null)
    }
  }, [])
  const view = presentationState(
    layout,
    room,
    rem,
    props.overview || props.featured,
    viewport > 740
  )
  const read = observeRows(board, props.results)
  // The Premier overview promotes the score and four readings on phones.
  // All other advanced views preserve the complete selected field order.
  const { focusMetric, setFocusMetric } = props
  const narrowFields = view.measures
  const scope = narrowFields.join("|")
  const card: FieldId[] = ["priority", "leader_curve", "copy_net", "copy_wins", "profit_gap"]
  const sorted = layout?.sort
  if (sorted && sorted !== "wallet" && !card.includes(sorted)) card[card.length - 1] = sorted
  const gridFields =
    view.narrow && !props.overview && narrowFields.length
      ? props.featured
        ? card
        : narrowFields
      : undefined
  const priority = props.overview
    ? focusMetric?.view === scope
      ? focusMetric.field
      : narrowFields.includes("copy_net")
        ? "copy_net"
        : narrowFields[0]
    : undefined
  const sort = layout?.sort
  const paused = sort && orderHeld(board, sort, props.results, props.compatible)
  const places =
    (props.overview || props.featured) &&
    !props.filtered &&
    !view.narrow &&
    sort === "priority" &&
    layout?.descending &&
    !paused &&
    !layout.hidden.includes("priority") &&
    props.displayed
      ? priorityPlaces(props.displayed, read)
      : undefined
  // The pinned name only needs an order control while the sorted heading
  // is outside the unpinned part of the scrollport.
  const [clippedOrder, setClippedOrder] = useState(false)
  const inset = -view.inset + "px"
  const observeHeading = useCallback(
    (head: HTMLTableCellElement) => {
      const host = head.closest("table")!.parentElement!
      const rtl = getComputedStyle(host).direction === "rtl"
      const observer = new IntersectionObserver(
        ([entry]) => setClippedOrder(entry.intersectionRatio < 0.98),
        {
          root: host,
          rootMargin: rtl ? "0px " + inset + " 0px 0px" : "0px 0px 0px " + inset,
          threshold: 0.98,
        }
      )
      observer.observe(head)
      return () => observer.disconnect()
    },
    [inset]
  )
  const trackOrder = !!sort && view.shift && !view.start.includes(sort)
  const showOrder =
    !!props.sortPage &&
    (props.overview ||
      view.narrow ||
      (sort && (paused || (trackOrder && clippedOrder) || layout?.hidden.includes(sort))))
  const showDaily = priority === "copy_net" && narrowFields.includes("daily_copy")
  const cellClass = (key: string, header = false) => {
    if (layout && key === "pick" && view.narrow)
      return (
        "p-0 @max-[18rem]:col-start-1 @max-[18rem]:row-start-1 " +
        (gridFields && !header ? "align-top pt-1" : "")
      )
    if (layout && key === "name")
      return (
        "ps-0 pe-1 " + (view.shift ? "bg-card group-data-[picked=true]:bg-picked border-e" : "")
      )
    if (benchmark && key.startsWith("difference-")) return "w-[16%] text-end @max-[52rem]:hidden"
    if (benchmark && (key === "pnl" || key === "volume"))
      return (
        "w-[17%] text-end @max-[52rem]:w-[24%] @max-[36rem]:w-[39%] " +
        (key === board.sort ? "" : "@max-[36rem]:hidden")
      )
    if (!layout) {
      const col = columnLayout[key] ?? columnLayout[key === board.sort ? "primary" : "secondary"]
      if (key !== board.sort) return col
      return col + (header ? " shadow-[inset_0_-2px_var(--primary)]" : " font-semibold")
    }
    // Boundaries follow the measures when a user changes column order.
    const divider = (view.dense || props.overview) && ["copy_net", "recent_net"].includes(key)
    const center = centered.has(key as FieldId)
    return (
      (divider && !header ? "border-s border-border " : "") +
      (key === sort && !paused && !view.narrow && header && key !== "priority"
        ? "shadow-[inset_0_-2px_var(--primary)] "
        : "") +
      (key === "name" || key === "pick"
        ? columnLayout[key]
        : (view.laptop
            ? "px-0.5 text-xs tracking-[-.02em] "
            : view.dense
              ? (header ? "px-1 text-xs " : "px-1.5 text-caption text-body font-medium ") +
                "tracking-[-.012em] "
              : "") +
          (props.overview && !header && view.dense
            ? "@min-[70rem]/density:[&_[data-reading]]:text-sm @min-[70rem]/density:[&_[data-reading=priority]>span]:text-xs "
            : "") +
          (center ? "text-center [&_[data-plot]]:mx-auto " : "text-end ") +
          (view.dense &&
          ["realized", "copy_net", "recent_net", "average_buy", "opposite_inventory"].includes(key)
            ? view.laptop
              ? key === "opposite_inventory"
                ? "pe-1 "
                : "pe-1.5 "
              : "pe-2 "
            : "") +
          "wrap-anywhere") +
      " " +
      (view.shift && view.start.includes(key)
        ? "bg-card group-data-[current=true]:bg-picked group-data-[picked=true]:bg-picked border-e"
        : "")
    )
  }
  const { rowSelection, canToggle } = selection
  const relative = !!benchmark
  const simple = !board.discovery && !!props.overview
  const wallets = useMemo(() => traderIdentities(board.rows), [board.rows])
  const columns = useMemo(() => {
    const available = board.discovery ? [] : simple ? [board.sort] : metricOptions(board.family)
    const [primary, ...secondaryMetrics] = rankedMetrics(board)
    const peaks = new Map(
      available.map((metric) => [metric, maximum(board.rows.map((r) => r[metric]))])
    )
    const scales = new Map(
      available.map((metric) => [metric, columnScale(board.rows.map((row) => row[metric]))])
    )
    return column.columns([
      column.display({
        id: "pick",
        header: () => (
          <>
            <span className="sr-only">Select</span>
            {!board.discovery && (
              <GitCompareArrows aria-hidden className="size-3.5 mx-auto text-muted-foreground" />
            )}
          </>
        ),
        cell: Pick,
      }),
      column.accessor("rank", {
        header: "Rank",
        cell: (info) => (
          <>
            <span className="hidden @max-[18rem]:inline">Rank </span>
            <Rank rank={info.getValue()} />
          </>
        ),
      }),
      column.accessor("name", {
        header: "Trader",
        cell: Inspect,
      }),
      ...(board.discovery ? measures : []),
      ...available.map((metric) =>
        column.accessor(metric, {
          header: heading(metric),
          cell: ({ row }) => {
            return (
              <>
                <span data-amount-label="" className="hidden @max-[18rem]:inline">
                  {metrics[metric]} · {board.definitions[metric].unit}{" "}
                </span>
                <span className="marketAmount">
                  <MetricValue
                    kind={presentation[metric]}
                    decimals={scales.get(metric)}
                    value={row.original[metric]}
                  />
                </span>
                <span className="@max-[36rem]:hidden block">
                  <ValueBar
                    value={row.original[metric]}
                    peak={peaks.get(metric)!}
                    change={metric === "pnl"}
                  />
                </span>
                {relative && (
                  <span className="hidden @max-[52rem]:block text-xs text-muted-foreground">
                    Δ <RelativeValue row={row.original} metric={metric} />
                  </span>
                )}
                {!simple &&
                  metric === primary &&
                  secondaryMetrics.map((secondary) => (
                    <small
                      key={secondary}
                      className="hidden @max-[36rem]:block font-normal text-xs leading-tight mt-0.5 text-muted-foreground wrap-anywhere"
                    >
                      <span className={secondary === "pnl" ? "" : "sr-only"}>
                        {metrics[secondary]}{" "}
                      </span>
                      <MetricValue
                        kind={presentation[secondary]}
                        value={row.original[secondary]}
                        decimals={scales.get(secondary)}
                      />{" "}
                      {board.definitions[secondary].unit}
                    </small>
                  ))}
              </>
            )
          },
        })
      ),
      ...(relative
        ? available.map((metric) =>
            column.display({
              id: "difference-" + metric,
              header: () => (
                <span
                  title={
                    "Difference from the highlighted trader · " + board.definitions[metric].unit
                  }
                >
                  Δ {metrics[metric]}{" "}
                  <small className="text-xs font-normal">{board.definitions[metric].unit}</small>
                </span>
              ),
              cell: ({ row }) => <RelativeValue row={row.original} metric={metric} />,
            })
          )
        : []),
      column.display({
        id: "detail",
        header: () => <span className="sr-only">Details</span>,
        cell: () => <ChevronRight className="rtl:-scale-x-100" size={16} />,
      }),
    ])
  }, [board, relative, simple])
  const table = useTable({
    features,
    data: props.displayed ?? board.rows,
    columns,
    getRowId: (row) => row.address,
    state: {
      rowSelection,
      columnVisibility: view.columnVisibility,
      columnOrder: view.columnOrder,
      columnPinning: view.columnPinning,
      columnSizing: view.columnSizing,
    },
    enableRowSelection: (row) => canToggle(row.id),
  })
  return (
    <RankingContext.Provider
      value={{
        ...props,
        wallets,
        read,
        priority,
        places,
        gridFields,
        dense: view.dense || !!props.overview,
      }}
    >
      {sort && paused && (
        <p className="text-caption px-3 py-1 bg-muted/40">
          {fields[sort][0]} inactive · Original order. Need two comparable results for the same
          dates and terms.
        </p>
      )}
      {layout && layout.pinned && !view.anchored && (
        <p className="px-3 py-1 text-caption text-muted-foreground">
          {fields[layout.pinned][0]} pin paused until there is room.
        </p>
      )}
      <Table
        ref={layout ? measureHost : undefined}
        onFocusCapture={
          view.inset
            ? (event) => {
                // A focused heading can be inside the scrollport but behind a pinned column.
                const cell = event.target.closest("th")
                if (!cell || cell.style.position === "sticky") return
                const host = event.currentTarget.parentElement!
                const rtl = getComputedStyle(host).direction === "rtl"
                const bounds = host.getBoundingClientRect()
                const rect = cell.getBoundingClientRect()
                const start = rtl ? bounds.right - rect.right : rect.left - bounds.left
                if (start < view.inset)
                  host.scrollBy({
                    left: (rtl ? -1 : 1) * (start - view.inset),
                    behavior: "instant",
                  })
              }
            : undefined
        }
        style={layout && !view.narrow ? { minWidth: view.width } : undefined}
        data-traders={layout ? "study" : "market"}
        density={layout ? "comparison" : "rankings"}
        contained={props.contained}
        aria-label={board.discovery ? "Traders in the sample" : "Trader rankings"}
        className="table-fixed tabular-nums @max-[18rem]:block"
      >
        <TableHeader className="@max-[18rem]:hidden">
          {table.getHeaderGroups().map((group) => (
            <TableRow key={group.id} className="bg-muted">
              {group.headers.map((header) => (
                <TableHead
                  key={header.id}
                  ref={trackOrder && header.column.id === sort ? observeHeading : undefined}
                  style={view.style(header.column.id)}
                  className={
                    (layout && view.narrow
                      ? "h-8 text-xs "
                      : "h-11 text-xs font-medium text-muted-foreground ") +
                    cellClass(header.column.id, true)
                  }
                  aria-label={
                    layout && header.column.id in fields
                      ? fields[header.column.id as FieldId][0]
                      : undefined
                  }
                  aria-sort={
                    layout?.sort &&
                    layout.sort === header.column.id &&
                    !orderHeld(board, layout.sort, props.results, props.compatible)
                      ? layout.descending
                        ? "descending"
                        : "ascending"
                      : !board.discovery && header.column.id === board.sort
                        ? "descending"
                        : undefined
                  }
                  scope="col"
                >
                  {layout && header.column.id === "name" ? (
                    <span
                      title={
                        places
                          ? "Numbers show priority order on this page. Ties share a place."
                          : undefined
                      }
                      className={
                        "relative min-h-target items-center justify-between gap-1 " +
                        (places ? "ps-[4.75rem] " : "ps-target ") +
                        (showDaily
                          ? "grid grid-cols-[minmax(0,1fr)_19%_31%] @max-[22rem]:flex"
                          : "flex")
                      }
                    >
                      {props.favorites && (
                        <Button
                          size="icon"
                          variant="ghost"
                          className="absolute start-0 inset-y-0 my-auto text-muted-foreground hover:text-primary aria-pressed:text-primary aria-pressed:[&>svg]:fill-current"
                          aria-label="Show starred traders only"
                          title={
                            props.favorites.onlyStarred
                              ? "Include unstarred traders"
                              : "Show starred traders only"
                          }
                          aria-pressed={props.favorites.onlyStarred}
                          onClick={props.favorites.toggleStarred}
                        >
                          <Star aria-hidden />
                        </Button>
                      )}
                      <span className="flex items-center justify-between gap-1 min-w-0 flex-1">
                        <span
                          className={
                            priority && showOrder
                              ? showDaily
                                ? "@max-[22rem]:sr-only"
                                : "sr-only"
                              : undefined
                          }
                        >
                          {props.favorites?.onlyStarred ? (
                            "Starred"
                          ) : (
                            <FlexRender header={header} />
                          )}
                        </span>
                        {showOrder && (
                          <PageOrder
                            headingVisible={
                              !view.narrow &&
                              !!sort &&
                              !paused &&
                              !layout.hidden.includes(sort) &&
                              !(trackOrder && clippedOrder)
                            }
                          />
                        )}
                      </span>
                      {showDaily && (
                        <span
                          title="14 completed UTC days"
                          className="text-center text-muted-foreground font-medium @max-[22rem]:hidden"
                        >
                          14D
                        </span>
                      )}
                      {priority && setFocusMetric && (
                        <ChoiceMenu<FieldId>
                          label="Visible metric"
                          className={
                            "w-auto justify-self-end border-0 bg-transparent text-xs! py-0 px-0! gap-1 shadow-none " +
                            (showDaily ? "max-w-full" : "max-w-[78%]")
                          }
                          selectedLabel={metricLabel(priority)}
                          options={
                            Object.fromEntries(
                              narrowFields.map((id) => [id, fields[id][0] + " · " + fields[id][2]])
                            ) as Record<FieldId, string>
                          }
                          value={priority}
                          onChange={(field) => setFocusMetric({ view: scope, field })}
                        />
                      )}
                    </span>
                  ) : (
                    <FlexRender header={header} />
                  )}
                </TableHead>
              ))}
            </TableRow>
          ))}
        </TableHeader>
        <TableBody className="@max-[18rem]:block">
          {table.getRowModel().rows.map((row) => (
            <TableRow
              key={row.id}
              data-wallet={row.id}
              data-current={row.id === active}
              data-picked={row.getIsSelected()}
              aria-current={row.id === active ? "true" : undefined}
              className="group relative isolate data-[picked=true]:bg-picked data-[picked=true]:hover:bg-picked @max-[18rem]:grid @max-[18rem]:grid-cols-[auto_minmax(0,1fr)] @max-[18rem]:items-center @max-[18rem]:gap-x-1 @max-[18rem]:gap-y-1 @max-[18rem]:p-2"
            >
              {row.getVisibleCells().map((cell) => (
                <TableCell
                  key={cell.id}
                  data-reading-role={
                    layout ? undefined : cell.column.id === board.sort ? "value" : cell.column.id
                  }
                  style={view.style(cell.column.id)}
                  className={
                    "@max-[36rem]:text-caption @max-[18rem]:h-auto @max-[18rem]:min-w-0 " +
                    cellClass(cell.column.id)
                  }
                >
                  <FlexRender cell={cell} />
                </TableCell>
              ))}
            </TableRow>
          ))}
        </TableBody>
      </Table>
      {layout && surface && (
        <ReadingCursor
          table={surface}
          rows={props.displayed ?? board.rows}
          read={read}
          shortAddress={wallets.short}
        />
      )}
    </RankingContext.Provider>
  )
})
