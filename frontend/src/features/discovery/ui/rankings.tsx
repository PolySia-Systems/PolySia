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
  observed,
  readingOrder,
  size,
  visible,
  type FieldId,
  type TableLayout,
  type OutcomesByWallet,
} from "../model/columns"
import { ArrowDown, ArrowDownUp, ChevronRight } from "lucide-react"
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

const columnLayout: Record<string, string> = {
  pick: "w-[3.375rem] p-0 @max-[43rem]:w-target @max-[18rem]:row-span-2",
  rank: "text-center w-[3.25rem] p-0 wrap-anywhere text-muted-foreground @max-[43rem]:w-10 @max-[36rem]:w-8 @max-[36rem]:text-xs @max-[18rem]:w-auto @max-[18rem]:text-start",
  name: "@max-[36rem]:px-1 @max-[18rem]:col-start-2 @max-[18rem]:px-0",
  primary:
    "w-[22%] text-end @max-[36rem]:font-semibold @max-[47rem]:w-[10.25rem] @max-[36rem]:w-[39%] @max-[24rem]:w-[9.875rem] @max-[22rem]:w-[9rem] @max-[36rem]:ps-0.5 @max-[36rem]:pe-2.5 @max-[18rem]:col-span-full @max-[18rem]:w-auto @max-[18rem]:px-0 @max-[18rem]:text-start",
  secondary: "w-[22%] text-end @max-[36rem]:hidden",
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
  layout?: TableLayout
  results?: OutcomesByWallet
  compatible?: boolean
  gesture: Activation
  board: Board
  selection: Selection
  active?: string
  inspect: (row: Trader, trigger: HTMLButtonElement) => void
  sortBy: (metric: Metric) => void
  observeSort?: (element: HTMLButtonElement) => () => void
}

// Keep renderer identities stable when new evidence arrives or the host reflows.
// Context supplies current callbacks and evidence without remounting the controls.
const RankingContext = createContext<
  (Props & { wallets: ReturnType<typeof traderIdentities>; priority?: FieldId }) | null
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
        className="ms-auto"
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
  const { inspect, wallets, board, gesture, layout, priority } = useRanking()
  const buyer = board.discovery?.buyers.find((r) => r.address === row.original.address)
  const pressed = useRef<Board | null>(null)
  return (
    <>
      <Button
        id={"inspect-" + row.original.address}
        variant="plain"
        size="plain"
        className="flex items-center gap-1 min-h-target w-full justify-start text-start after:absolute after:inset-0 @max-[24rem]:flex-wrap"
        onPointerDown={() => {
          pressed.current = board
        }}
        onPointerCancel={() => {
          pressed.current = null
        }}
        onClick={(event) => {
          if (!event.detail || pressed.current === board) {
            gesture.clearFeedback()
            inspect(row.original, event.currentTarget)
          } else if (pressed.current) gesture.reject(row.original.address)
          pressed.current = null
        }}
      >
        <span className="sr-only">Inspect</span>
        <span className="min-w-0 flex-1">
          {layout?.hidden.includes("wallet") ? (
            <bdi className="wrap-anywhere">{wallets.short(row.original.address)}</bdi>
          ) : (
            <Identity row={row.original} compact wallets={wallets} />
          )}
          {board.discovery && (
            <small className="block text-xs text-muted-foreground">
              {buyer
                ? "Event buyer · " +
                  buyer.events +
                  " sampled " +
                  (buyer.events === 1 ? "event" : "events") +
                  (buyer.unattributed_buy_at ? " · Incomplete event data" : "") +
                  " · Rank unchecked"
                : "All-time board · #" + row.original.rank}
            </small>
          )}
        </span>
        {priority && (
          <span className="text-end min-w-0 w-2/5 shrink-0 wrap-anywhere">
            <span className="text-muted-foreground text-xs block">{fields[priority][0]}</span>
            <MeasureValue id={priority} trader={row.original} />
          </span>
        )}
      </Button>
      {gesture.feedback && gesture.address === row.original.address && (
        <span role="status" className="text-warning text-caption wrap-anywhere">
          {gesture.feedback}
        </span>
      )}
    </>
  )
}
function MeasureValue({ id, trader }: { id: FieldId; trader: Trader }) {
  const { board, results } = useRanking()
  const result = observed(board, trader, id, results)
  if (result.value === undefined)
    return <span className="text-muted-foreground text-caption">Unavailable</span>
  return (
    <>
      <span className="font-medium tabular-nums">{result.value}</span>
      <small className="block text-xs text-muted-foreground">{result.unit}</small>
    </>
  )
}
function measure(id: FieldId) {
  return function Reading({ row }: { row: { original: Trader } }) {
    return <MeasureValue id={id} trader={row.original} />
  }
}
const measures = ids
  .filter((id) => id !== "wallet")
  .map((id) => column.display({ id, header: fields[id][0], cell: measure(id) }))

function presentationState(layout: TableLayout | undefined, room: number, rem: number) {
  const order = layout ? visible(layout).filter((k) => k !== "wallet") : []
  const narrow = room < rem * 29
  const fixed: Record<string, number> = {
    pick: Math.ceil(rem * 3.375),
    name: layout && !layout.hidden.includes("wallet") ? size(layout, "wallet") : 148,
  }
  const pin = layout?.pinned
  const anchored =
    layout &&
    pin &&
    pin !== "wallet" &&
    order.includes(pin) &&
    room > fixed.pick + fixed.name + size(layout, pin) + rem * 11
      ? pin
      : null
  const start = layout && !narrow ? ["pick", "name", ...(anchored ? [anchored] : [])] : []
  const columnVisibility: Record<string, boolean> = { rank: !layout, detail: !layout }
  if (layout)
    for (const id of layout.order) {
      if (id === "wallet") continue
      columnVisibility[id] = order.includes(id) && !narrow
      if (columnVisibility[id]) fixed[id] = size(layout, id)
    }
  const width = Object.values(fixed).reduce((a, b) => a + b, 0)
  const shift = layout && !narrow && width > room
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
    shift,
    start,
    width,
    anchored,
    priority: narrow
      ? pin && pin !== "wallet" && order.includes(pin)
        ? pin
        : order[0]
      : undefined,
    narrow,
    columnVisibility,
    columnOrder: layout ? ["pick", "name", ...order] : [],
    columnPinning: { start, end: [] },
    columnSizing: layout ? fixed : {},
  }
}
export const Rankings = memo(function Rankings(props: Props) {
  const { board, selection, active, layout } = props
  const [[room, rem], setRoom] = useState([0, 16])
  const measureHost = useCallback((el: HTMLTableElement) => {
    const host = el.parentElement!
    const scan = () =>
      setRoom([host.clientWidth, parseFloat(getComputedStyle(document.documentElement).fontSize)])
    const observer = new ResizeObserver(scan)
    observer.observe(host)
    observer.observe(el)
    scan()
    return () => observer.disconnect()
  }, [])
  const view = presentationState(layout, room, rem)
  const cellClass = (key: string) => {
    if (!layout)
      return columnLayout[key] ?? columnLayout[key === board.sort ? "primary" : "secondary"]
    return (
      (key === "name" || key === "pick" ? columnLayout[key] : "text-end wrap-anywhere") +
      " " +
      (view.shift && view.start.includes(key)
        ? "bg-card group-data-[current=true]:bg-picked group-data-[picked=true]:bg-picked border-e"
        : "")
    )
  }
  const { rowSelection, canToggle } = selection
  const wallets = useMemo(() => traderIdentities(board.rows), [board.rows])
  const columns = useMemo(() => {
    const available = board.discovery ? [] : metricOptions(board.family)
    const [primary, ...secondaryMetrics] = rankedMetrics(board)
    const scales = new Map(
      available.map((metric) => [metric, columnScale(board.rows.map((row) => row[metric]))])
    )
    return column.columns([
      column.display({
        id: "pick",
        header: () => <span className="sr-only">Select</span>,
        cell: Pick,
      }),
      column.accessor("rank", {
        header: "Rank",
        cell: (info) => (
          <>
            <span className="hidden @max-[18rem]:inline">Rank </span>
            {info.getValue() ?? "—"}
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
                <span className="hidden @max-[18rem]:inline">
                  {metrics[metric]} · {board.definitions[metric].unit}{" "}
                </span>
                <MetricValue
                  kind={presentation[metric]}
                  decimals={scales.get(metric)}
                  value={row.original[metric]}
                />
                {metric === primary &&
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
      column.display({
        id: "detail",
        header: () => <span className="sr-only">Details</span>,
        cell: () => <ChevronRight className="rtl:-scale-x-100" size={16} />,
      }),
    ])
  }, [board])
  const table = useTable({
    features,
    data: layout ? readingOrder(layout, board, props.results, props.compatible) : board.rows,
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
    <RankingContext.Provider value={{ ...props, wallets, priority: view.priority }}>
      {layout && (view.narrow || (layout.pinned && !view.anchored)) && (
        <p className="px-3 py-1 text-caption text-muted-foreground">
          {view.narrow && "Inspect a trader for all selected measures. "}
          {layout.pinned &&
            !view.anchored &&
            fields[layout.pinned][0] + " pin paused until there is room."}
        </p>
      )}
      <Table
        ref={layout ? measureHost : undefined}
        style={layout && !view.narrow ? { minWidth: view.width } : undefined}
        density="rankings"
        aria-label={board.discovery ? "Traders in the sample" : "Trader rankings"}
        className="table-fixed tabular-nums @max-[18rem]:block"
      >
        <TableHeader className="@max-[18rem]:hidden">
          {table.getHeaderGroups().map((group) => (
            <TableRow key={group.id} className="bg-background/70">
              {group.headers.map((header) => (
                <TableHead
                  key={header.id}
                  style={view.style(header.column.id)}
                  className={"h-12 text-compact " + cellClass(header.column.id)}
                  aria-sort={
                    layout?.sort === header.column.id
                      ? layout.descending
                        ? "descending"
                        : "ascending"
                      : !board.discovery && header.column.id === board.sort
                        ? "descending"
                        : undefined
                  }
                  scope="col"
                >
                  <FlexRender header={header} />
                </TableHead>
              ))}
            </TableRow>
          ))}
        </TableHeader>
        <TableBody className="@max-[18rem]:block">
          {table.getRowModel().rows.map((row) => (
            <TableRow
              key={row.id}
              data-current={row.id === active}
              data-picked={row.getIsSelected()}
              aria-current={row.id === active ? "true" : undefined}
              className="group relative isolate data-[picked=true]:bg-picked @max-[18rem]:grid @max-[18rem]:grid-cols-[auto_minmax(0,1fr)] @max-[18rem]:items-center @max-[18rem]:gap-x-1 @max-[18rem]:gap-y-1 @max-[18rem]:p-2"
            >
              {row.getVisibleCells().map((cell) => (
                <TableCell
                  key={cell.id}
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
    </RankingContext.Provider>
  )
})
