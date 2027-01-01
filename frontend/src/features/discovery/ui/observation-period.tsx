import { useState } from "react"
import { CalendarRange } from "lucide-react"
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
import { recordedWindow, type PeriodDays } from "../model/columns"
import { traderIdentities, type Board, type Trader } from "../model/markets"

const lengths = { fortnight: 14, month: 30, quarter: 90 } as const
export function PeriodChoice({
  days,
  choose,
}: {
  days: PeriodDays
  choose: (value: PeriodDays) => void
}) {
  return (
    <Segments
      label="Observation period"
      value={days === 14 ? "fortnight" : days === 30 ? "month" : "quarter"}
      options={{ fortnight: "14D", month: "30D", quarter: "90D" }}
      onChange={(key) => choose(lengths[key])}
    />
  )
}

type Props = { board: Board; rows: Trader[]; blocked: boolean }

export function ObservationPeriod(props: Props) {
  return (
    <Sheet>
      <SheetTrigger
        render={
          <Button
            aria-label="Observation period"
            title="Observation period"
            variant="ghost"
            className={
              toolbar.field +
              " before:border before:border-divider before:bg-surface text-caption @max-[80rem]:size-target @max-[80rem]:p-0"
            }
          />
        }
      >
        <CalendarRange aria-hidden />
        <span className="@max-[80rem]:sr-only">14D · 30D · 90D</span>
      </SheetTrigger>
      <SheetContent className="w-full max-w-[37rem]">
        <SheetHeader>
          <SheetTitle>Observation period</SheetTitle>
          <SheetDescription>
            Simulated copy PnL in USD for completed UTC days. Each result ends at its own last
            recorded midnight. Changing the period leaves the original ranking and full replay
            intact.
          </SheetDescription>
        </SheetHeader>
        <PeriodResults {...props} />
      </SheetContent>
    </Sheet>
  )
}

function PeriodResults({ board, rows, blocked }: Props) {
  const [days, choose] = useState<PeriodDays>(30)
  const names = traderIdentities(rows)
  const records =
    !blocked && !board.stale
      ? rows.flatMap((row) => recordedWindow({ board, row }, days) ?? [])
      : []
  const peak = maximum(records.flatMap((record) => record.series.map(([, v]) => v)))
  return (
    <div className="grid gap-3 mt-4">
      <PeriodChoice days={days} choose={choose} />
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
