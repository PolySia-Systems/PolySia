import { useMemo, useState } from "react"
import { CalendarRange, Info } from "lucide-react"
import { Segments, toolbar } from "@/components/controls"
import { Button } from "@/components/ui/button"
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
  SheetTrigger,
} from "@/components/ui/sheet"
import { DailyBars, maximum } from "@/financial/reading"
import { MetricValue } from "@/financial/values"
import {
  periodReadings,
  recordedWindow,
  simulationBasis,
  type OutcomesByWallet,
  type PeriodDays,
  type Question,
} from "../model/columns"
import { traderIdentities, type Board, type Trader } from "../model/markets"

import type { ReplayOptions } from "../state/collection"
const lengths = { fortnight: 14, month: 30, quarter: 90 } as const
export function PeriodChoice({
  days,
  choose,
}: {
  days?: PeriodDays
  choose: (value: PeriodDays) => void
}) {
  return (
    <Segments
      label="Observation period"
      value={
        days === undefined
          ? undefined
          : days === 14
            ? "fortnight"
            : days === 30
              ? "month"
              : "quarter"
      }
      options={{ fortnight: "14D", month: "30D", quarter: "90D" }}
      onChange={(key) => choose(lengths[key])}
    />
  )
}

export function useObservationPeriod(
  board: Board | undefined,
  question: Question,
  retained: { board: Board; row: Trader }[],
  blocked: boolean
) {
  const [selected, select] = useState<PeriodDays | "full">()
  const selection = retained.map(({ row }) => row.address).join("/")
  const [chart, setChart] = useState<ReplayOptions & { selection: string }>()
  const options: ReplayOptions =
    chart?.selection === selection ? chart : { plot: "copy", omit: false }
  const supported =
    (question === "overview" || question === "all") &&
    !!board?.discovery &&
    (board.discovery.buyers.some((b) => b.automatic?.copy_result) ||
      retained.some(
        (p) =>
          p.board.discovery?.revision === board.discovery?.revision &&
          p.board.discovery?.buyers.some(
            (b) => b.address === p.row.address && b.automatic?.copy_result
          )
      ))
  const initial = useMemo(() => {
    if (!supported || !board) return
    const covered = (days: PeriodDays) =>
      board.rows.some((row) => recordedWindow({ board, row }, days)) ||
      retained.some(
        (p) => p.board.discovery?.revision === board.discovery?.revision && recordedWindow(p, days)
      )
    if (covered(30)) return 30
    if (covered(14)) return 14
  }, [board, retained, supported])
  const active = supported && selected !== "full" ? (selected ?? initial) : undefined
  const projected = useMemo(
    () => (board && active ? periodReadings(board, active, blocked) : undefined),
    [active, board, blocked]
  )
  return {
    supported,
    active,
    projected,
    savedWindow: selected ?? active ?? (supported ? ("full" as const) : undefined),
    options,
    setOptions: (next: ReplayOptions) => setChart({ ...next, selection }),
    restore: (
      selection: string,
      period: PeriodDays | "full" | undefined,
      options: ReplayOptions
    ) => {
      select(period)
      setChart({ selection, plot: options.plot, omit: options.omit })
    },
    choose: (period: PeriodDays | "full") => {
      select(period)
      setChart(undefined)
    },
    days: active ?? (selected === "full" ? 30 : (selected ?? 30)),
  }
}
export type Observation = ReturnType<typeof useObservationPeriod>

type Props = { board: Board; rows: Trader[]; blocked: boolean; observation: Observation }

export function SimulationBasis({
  board,
  rows,
  blocked,
  results,
}: {
  board?: Board
  rows: Trader[]
  blocked: boolean
  results: OutcomesByWallet | undefined
}) {
  const basis = simulationBasis(board, rows, blocked, results)
  return (
    <Sheet>
      <SheetTrigger
        render={
          <Button
            variant="ghost"
            className="min-w-0 max-w-full text-caption text-muted-foreground"
          />
        }
      >
        Copy basis
        <span className="min-w-0 tabular-nums text-foreground truncate">{basis.label}</span>
        <Info aria-hidden />
      </SheetTrigger>
      <SheetContent>
        <SheetHeader>
          <SheetTitle>Simulated copy basis</SheetTitle>
          <SheetDescription>
            Recorded starting capital for the current results. This does not set your trading
            budget.
          </SheetDescription>
        </SheetHeader>
        <p className="font-semibold tabular-nums wrap-anywhere">{basis.label}</p>
        <p>{basis.detail}</p>
      </SheetContent>
    </Sheet>
  )
}

export function ObservationPeriod(props: Props) {
  const { active, supported, choose } = props.observation
  return (
    <>
      {supported && (
        <div className="@max-[83rem]:hidden">
          <PeriodChoice days={active} choose={choose} />
        </div>
      )}
      <Sheet>
        <SheetTrigger
          render={
            <Button
              aria-label="Observation period"
              title={
                supported
                  ? "Copy PnL · " + (active ? active + " completed UTC days" : "Full replay")
                  : "Observation period"
              }
              aria-description={
                supported
                  ? (active ? active + " completed UTC days" : "Full replay") +
                    " in Discovery and Compare"
                  : "Preview available replays"
              }
              variant="ghost"
              className={
                toolbar.field +
                " before:border before:border-divider before:bg-surface text-caption @max-[80rem]:size-target @max-[80rem]:p-0"
              }
            />
          }
        >
          <CalendarRange aria-hidden className={supported ? "@max-[83rem]:hidden" : undefined} />
          <span className={supported ? "@min-[83rem]:sr-only" : "@max-[80rem]:sr-only"}>
            {supported ? (active ? active + "D" : "Full") : "14D · 30D · 90D"}
          </span>
        </SheetTrigger>
        <SheetContent className="w-full max-w-[37rem]">
          <SheetHeader>
            <SheetTitle>Observation period</SheetTitle>
            <SheetDescription>
              Simulated copy PnL in USD for completed UTC days. Each result ends at its own last
              recorded midnight.{" "}
              {supported
                ? "The period sets Copy PnL in Discovery and Compare. Daily bars still cover 14 days."
                : "Choose Overview or All 17 to apply a recorded period to the table."}
            </SheetDescription>
          </SheetHeader>
          <PeriodResults {...props} />
        </SheetContent>
      </Sheet>
    </>
  )
}

function PeriodResults({ board, rows, blocked, observation }: Props) {
  const { days, choose, supported, active } = observation
  const names = traderIdentities(rows)
  const records =
    !blocked && !board.stale
      ? rows.flatMap((row) => recordedWindow({ board, row }, days) ?? [])
      : []
  const peak = maximum(records.flatMap((record) => record.series.map(([, v]) => v)))
  return (
    <div className="grid gap-3 mt-4">
      <div className="flex items-center flex-wrap gap-2">
        <PeriodChoice days={supported ? active : days} choose={choose} />
        {supported && (
          <Button variant="outline" aria-pressed={!active} onClick={() => choose("full")}>
            Full replay
          </Button>
        )}
      </div>
      {supported && !active && (
        <p className="text-caption">
          Full replay shown in the table. The preview below covers {days} days.
        </p>
      )}
      <p role="status" className="text-caption text-muted-foreground">
        {blocked || board.stale
          ? "Refresh the sample to check these results."
          : !rows.length
            ? "No traders match your filters."
            : !records.length
              ? "No complete " +
                days +
                "-day replays for the visible traders. A replay needs uninterrupted coverage and verified daily balances."
              : records.length +
                " of " +
                rows.length +
                " visible traders have complete " +
                days +
                "-day replays. Dates and capital can differ."}
      </p>
      {records.map(({ row, series, total, without }) => (
        <article className="border-t py-3 grid gap-1" key={row.address}>
          <div className="flex items-center flex-wrap justify-between gap-2 font-semibold">
            <bdi>{names.name(row)}</bdi>
            <span className="text-lg tabular-nums">
              <MetricValue kind="change" value={total} /> USD
            </span>
          </div>
          <p className="text-caption text-muted-foreground">
            {series[0][0]} to {series[days - 1][0]} UTC
          </p>
          <DailyBars series={series} ceiling={peak} />
          <p className="text-caption">
            Without best day · <MetricValue kind="change" value={without} /> USD
          </p>
        </article>
      ))}
    </div>
  )
}
