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
import { Identity } from "@/components/identity"
import { amount, metrics, nameOf, type Board, type Trader, type Metric } from "@/research"

const features = tableFeatures({ rowSelectionFeature })
const column = createColumnHelper<typeof features, Trader>()

export function Money({ value }: { value: Trader["pnl"] }) {
  const sign =
    value === null || !/[1-9]/.test(value) ? "flat" : value.startsWith("-") ? "loss" : "gain"
  return <bdi className={"amount " + sign}>{amount(value, true)}</bdi>
}

type Props = {
  board: Board
  selected: string[]
  active: string
  inspect: (row: Trader) => void
  toggle: (address: string) => void
  sortBy: (metric: Metric) => void
}

export function Rankings({ board, selected, active, inspect, toggle, sortBy }: Props) {
  const volume = board.family !== "combos"
  const columns = useMemo(() => {
    const heading = (metric: Metric) => {
      const current = board.sort === metric
      return (
        <button
          className="metric-heading"
          aria-disabled={current}
          onClick={() => {
            if (!current) sortBy(metric)
          }}
        >
          <span className="sr-only">Rank by</span>
          <span>
            {metrics[metric]} <small>{board.definitions[metric].unit}</small>
          </span>
          {current ? <ArrowDown size={15} /> : <ArrowDownUp size={14} />}
        </button>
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
              className="row-check"
              title={disabled ? "Choose up to three traders" : "Add to comparison"}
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
      column.accessor("rank", { header: "Rank", cell: (info) => info.getValue() ?? "—" }),
      column.accessor("name", {
        header: "Trader",
        cell: ({ row }) => (
          <button className="inspect" onClick={() => inspect(row.original)}>
            <span className="sr-only">Inspect</span>
            <Identity row={row.original} />
          </button>
        ),
      }),
      column.accessor("pnl", {
        header: () => heading("pnl"),
        cell: (info) => (
          <>
            <Money value={info.getValue()} />
            {volume && (
              <small className="mobile-volume">
                {amount(info.row.original.volume)} {board.definitions.volume.unit}
              </small>
            )}
          </>
        ),
      }),
      ...(volume
        ? [
            column.accessor("volume", {
              header: () => heading("volume"),
              cell: (info) => <bdi className="amount">{amount(info.getValue())}</bdi>,
            }),
          ]
        : []),
      column.display({
        id: "detail",
        header: () => <span className="sr-only">Details</span>,
        cell: () => <ChevronRight size={16} />,
      }),
    ])
  }, [board, inspect, sortBy, toggle, volume])
  const table = useTable({
    features,
    data: board.rows,
    columns,
    getRowId: (row) => row.address,
    state: { rowSelection: Object.fromEntries(selected.map((address) => [address, true])) },
    enableRowSelection: (row) => selected.length < 3 || selected.includes(row.id),
  })
  return (
    <Table aria-label="Trader rankings">
      <TableHeader>
        {table.getHeaderGroups().map((group) => (
          <TableRow key={group.id}>
            {group.headers.map((header) => (
              <TableHead
                key={header.id}
                data-col={header.column.id}
                aria-sort={header.column.id === board.sort ? "descending" : undefined}
                scope="col"
              >
                <FlexRender header={header} />
              </TableHead>
            ))}
          </TableRow>
        ))}
      </TableHeader>
      <TableBody>
        {table.getRowModel().rows.map((row) => (
          <TableRow key={row.id} data-current={row.id === active} data-marked={row.getIsSelected()}>
            {row.getAllCells().map((cell) => (
              <TableCell key={cell.id} data-col={cell.column.id}>
                <FlexRender cell={cell} />
              </TableCell>
            ))}
          </TableRow>
        ))}
      </TableBody>
    </Table>
  )
}
