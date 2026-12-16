import { Button } from "@/components/ui/button"
import { nameOf } from "@/domain/wallet"
import { comparisonLimit, type Selection } from "../state/comparison"
import { useMemo } from "react"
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
import { MetricValue } from "@/financial/values"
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
  pnl: "w-[22%] text-end @max-[36rem]:w-[39%] @max-[36rem]:ps-0.5 @max-[36rem]:pe-2.5 @max-[18rem]:col-span-full @max-[18rem]:w-auto @max-[18rem]:px-0 @max-[18rem]:text-start",
  volume: "w-[22%] text-end @max-[36rem]:hidden",
  detail:
    "w-10 text-muted-foreground @max-[43rem]:w-7 @max-[43rem]:px-0 @max-[36rem]:hidden group-data-[current=true]:text-primary",
}
const features = tableFeatures({ rowSelectionFeature })
const column = createColumnHelper<typeof features, Trader>()

type Props = {
  board: Board
  selection: Selection
  active?: string
  inspect: (row: Trader, trigger: HTMLButtonElement) => void
  sortBy: (metric: Metric) => void
}

export function Rankings({ board, selection, active, inspect, sortBy }: Props) {
  const { rowSelection, toggle, canToggle } = selection
  const columns = useMemo(() => {
    const available = metricOptions(board.family)
    const heading = (metric: Metric) => {
      const current = board.sort === metric
      return (
        <Button
          variant="plain"
          size="plain"
          className="ms-auto flex min-h-target max-w-full items-center gap-1 justify-end text-end aria-disabled:text-primary hover:text-primary [&_svg]:shrink-0"
          aria-disabled={current}
          onClick={() => {
            if (!current) sortBy(metric)
          }}
        >
          <span className="sr-only">Rank by</span>
          <span>
            {metrics[metric]}{" "}
            <small className="font-normal text-muted-foreground text-[.7rem] @max-[43rem]:block">
              {board.definitions[metric].unit}
            </small>
          </span>
          {current ? <ArrowDown size={15} /> : <ArrowDownUp size={14} />}
        </Button>
      )
    }
    return column.columns([
      column.display({
        id: "pick",
        header: () => <span className="sr-only">Select</span>,
        cell: ({ row }) => {
          const disabled = !row.getCanSelect()
          return (
            <label
              className="relative z-10 flex min-h-target min-w-target items-center justify-center cursor-pointer"
              title={
                disabled ? "Choose up to " + comparisonLimit + " traders" : "Add to comparison"
              }
            >
              <Checkbox
                checked={row.getIsSelected()}
                disabled={disabled}
                aria-label={"Compare " + nameOf(row.original)}
                onCheckedChange={() => toggle(row.id)}
              />
            </label>
          )
        },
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
        cell: ({ row }) => (
          <Button
            variant="plain"
            size="plain"
            className="flex items-center min-h-target w-full justify-start text-start after:absolute after:inset-0"
            onClick={(event) => inspect(row.original, event.currentTarget)}
          >
            <span className="sr-only">Inspect</span>
            <Identity row={row.original} compact />
          </Button>
        ),
      }),
      ...available.map((metric, index) =>
        column.accessor(metric, {
          header: () => heading(metric),
          cell: ({ row }) => (
            <>
              <span className="hidden @max-[18rem]:inline">
                {metrics[metric]} · {board.definitions[metric].unit}{" "}
              </span>
              <MetricValue kind={presentation[metric]} value={row.original[metric]} />
              {index === 0 &&
                available.slice(1).map((secondary) => (
                  <small
                    key={secondary}
                    className="hidden @max-[36rem]:block text-[.6875rem] leading-tight mt-0.5 text-muted-foreground wrap-anywhere"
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
          ),
        })
      ),
      column.display({
        id: "detail",
        header: () => <span className="sr-only">Details</span>,
        cell: () => <ChevronRight className="rtl:-scale-x-100" size={16} />,
      }),
    ])
  }, [board, inspect, sortBy, toggle])
  const table = useTable({
    features,
    data: board.rows,
    columns,
    getRowId: (row) => row.address,
    state: { rowSelection },
    enableRowSelection: (row) => canToggle(row.id),
  })
  return (
    <Table aria-label="Trader rankings" className="table-fixed tabular-nums @max-[18rem]:block">
      <TableHeader className="@max-[18rem]:hidden">
        {table.getHeaderGroups().map((group) => (
          <TableRow key={group.id} className="bg-background/70">
            {group.headers.map((header) => (
              <TableHead
                key={header.id}
                className={"h-12 text-compact " + columnLayout[header.column.id]}
                aria-sort={header.column.id === board.sort ? "descending" : undefined}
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
            className="group relative isolate @max-[18rem]:grid @max-[18rem]:grid-cols-[auto_minmax(0,1fr)] @max-[18rem]:items-center @max-[18rem]:gap-x-1 @max-[18rem]:gap-y-1 @max-[18rem]:p-2 hover:bg-primary/5 data-[current=true]:bg-picked data-[current=true]:shadow-current forced-colors:data-[current=true]:outline-2 has-[button:focus-visible]:outline-2 has-[button:focus-visible]:-outline-offset-2 has-[button:focus-visible]:outline-ring"
          >
            {row.getAllCells().map((cell) => (
              <TableCell
                key={cell.id}
                className={
                  "h-row @max-[36rem]:h-16 @max-[36rem]:text-caption @max-[18rem]:h-auto @max-[18rem]:min-w-0 " +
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
  )
}
