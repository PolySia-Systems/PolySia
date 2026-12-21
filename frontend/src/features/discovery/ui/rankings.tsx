import type { Activation } from "../state/use-rankings"
import { Label } from "@/components/ui/label"
import { Button } from "@/components/ui/button"
import { walletSet } from "@/domain/wallet"
import { comparisonLimit, type Selection } from "../state/comparison"
import { createContext, memo, useContext, useMemo, useRef } from "react"
import { ArrowDown, ArrowDownUp, ChevronRight } from "lucide-react"
import {
  createColumnHelper,
  FlexRender,
  rowSelectionFeature,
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
  metrics,
  type Board,
  type Trader,
  type Metric,
} from "@/features/discovery/model/markets"

const columnLayout: Record<string, string> = {
  pick: "w-[3.375rem] p-0 @max-[43rem]:w-target @max-[18rem]:row-span-2",
  rank: "text-center w-[3.25rem] p-0 wrap-anywhere text-muted-foreground @max-[43rem]:w-10 @max-[36rem]:w-8 @max-[36rem]:text-xs @max-[18rem]:w-auto @max-[18rem]:text-start",
  name: "@max-[36rem]:px-1 @max-[18rem]:col-start-2 @max-[18rem]:px-0",
  pnl: "w-[22%] text-end @max-[47rem]:w-[10.25rem] @max-[36rem]:w-[39%] @max-[24rem]:w-[9.125rem] @max-[36rem]:ps-0.5 @max-[36rem]:pe-2.5 @max-[18rem]:col-span-full @max-[18rem]:w-auto @max-[18rem]:px-0 @max-[18rem]:text-start",
  volume: "w-[22%] text-end @max-[36rem]:hidden",
  detail:
    "w-10 text-muted-foreground @max-[43rem]:w-7 @max-[43rem]:px-0 @max-[36rem]:hidden group-data-[current=true]:text-primary",
}
const features = tableFeatures({ rowSelectionFeature })
const column = createColumnHelper<typeof features, Trader>()

type Props = {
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
const RankingContext = createContext<(Props & { wallets: ReturnType<typeof walletSet> }) | null>(
  null
)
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
    selection: { toggle },
    wallets,
  } = useRanking()
  const disabled = !row.getCanSelect()
  return (
    <Label
      className="relative z-10 flex min-h-target min-w-target items-center justify-center cursor-pointer"
      title={disabled ? "Choose up to " + comparisonLimit + " traders" : "Add to comparison"}
    >
      <Checkbox
        checked={row.getIsSelected()}
        disabled={disabled}
        aria-label={"Compare " + wallets.name(row.original)}
        onCheckedChange={() => toggle(row.id)}
      />
    </Label>
  )
}
function Inspect({ row }: { row: { original: Trader } }) {
  const { inspect, wallets, board, gesture } = useRanking()
  const pressed = useRef<Board | null>(null)
  return (
    <>
      <Button
        id={"inspect-" + row.original.address}
        variant="plain"
        size="plain"
        className="flex items-center min-h-target w-full justify-start text-start after:absolute after:inset-0"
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
        <span className="min-w-0">
          <Identity row={row.original} compact wallets={wallets} />
          {board.discovery && (
            <small className="block text-xs text-muted-foreground">
              {row.original.rank === null ? "Event buyer" : "All-time board"}
            </small>
          )}
        </span>
      </Button>
      {gesture.feedback && gesture.address === row.original.address && (
        <span role="status" className="text-warning text-caption wrap-anywhere">
          {gesture.feedback}
        </span>
      )}
    </>
  )
}
export const Rankings = memo(function Rankings(props: Props) {
  const { board, selection, active } = props
  const { rowSelection, canToggle } = selection
  const wallets = useMemo(() => walletSet(board.rows.map((r) => r.address)), [board.rows])
  const columns = useMemo(() => {
    const available = board.discovery ? (["pnl"] as const) : metricOptions(board.family)
    const buyers = new Map(board.discovery?.buyers.map((b) => [b.address, b]))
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
      ...available.map((metric, index) =>
        column.accessor(metric, {
          header: heading(metric),
          cell: ({ row }) => {
            const buyer = buyers.get(row.original.address)
            if (buyer)
              return (
                <span className="text-caption">
                  <strong>
                    {buyer.events} sampled {buyer.events === 1 ? "event" : "events"}
                  </strong>
                  <small className="block text-muted-foreground">Rank unchecked</small>
                </span>
              )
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
                {index === 0 &&
                  available.slice(1).map((secondary) => (
                    <small
                      key={secondary}
                      className="hidden @max-[36rem]:block text-xs leading-tight mt-0.5 text-muted-foreground wrap-anywhere"
                    >
                      <span className="hidden @max-[18rem]:inline">{metrics[secondary]} </span>
                      <MetricValue
                        kind={presentation[secondary]}
                        value={row.original[secondary]}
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
    data: board.rows,
    columns,
    getRowId: (row) => row.address,
    state: { rowSelection },
    enableRowSelection: (row) => canToggle(row.id),
  })
  return (
    <RankingContext.Provider value={{ ...props, wallets }}>
      <Table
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
                  className={
                    "h-12 text-compact " +
                    (board.discovery && header.column.id === "pnl"
                      ? "w-[42%] text-end"
                      : columnLayout[header.column.id])
                  }
                  aria-sort={
                    !board.discovery && header.column.id === board.sort ? "descending" : undefined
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
              aria-current={row.id === active ? "true" : undefined}
              className="group relative isolate @max-[18rem]:grid @max-[18rem]:grid-cols-[auto_minmax(0,1fr)] @max-[18rem]:items-center @max-[18rem]:gap-x-1 @max-[18rem]:gap-y-1 @max-[18rem]:p-2"
            >
              {row.getAllCells().map((cell) => (
                <TableCell
                  key={cell.id}
                  className={
                    "@max-[36rem]:text-caption @max-[18rem]:h-auto @max-[18rem]:min-w-0 " +
                    columnLayout[cell.column.id]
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
