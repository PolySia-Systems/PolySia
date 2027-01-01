import { useState } from "react"
import { Segments } from "@/components/controls"
import { ObservationSeries } from "@/components/observation-series"
import { ReadingValue, DailyBars, maximum } from "@/financial/reading"
import { PeriodChoice, type Observation } from "./observation-period"
import { observed, type OutcomesByWallet, replayWindows, type PeriodDays } from "../model/columns"
import { observationTime } from "@/platform/format/time"
import { Button } from "@/components/ui/button"
import { Alert } from "@/components/ui/alert"
import { chartAmount, formatDecimal } from "@/financial/decimal"
import { MetricValue } from "@/financial/values"
import { X, ArrowLeft, ArrowRight } from "lucide-react"
import {
  traderIdentities,
  rankedMetrics,
  metricNames,
  presentation,
  type Board,
} from "../model/markets"
import { rankingLabel } from "../model/scope"
import { assessComparison, type Selection } from "../state/comparison"

export type Measures = Partial<Record<Board["sort"], number>>
export function comparisonView(
  selection: Selection,
  board: Board,
  blocked: boolean,
  observation: Observation
) {
  const basis = assessComparison(selection, board, blocked)
  const { picks } = selection
  const scale: Measures = {}
  if (basis.gap) {
    for (const key of rankedMetrics(basis.first)) {
      const amounts = picks.map(({ row }) => chartAmount(row[key]))
      if (amounts.every((v): v is number => v !== null && v >= 0)) {
        const max = Math.max(...amounts)
        if (max > 0 && amounts.filter((v) => v === max).length === 1) scale[key] = max
      }
    }
  }
  const wallets = traderIdentities(picks.map((p) => p.row))
  const days =
    board.discovery &&
    !blocked &&
    !board.stale &&
    basis.shared &&
    !selection.earlier &&
    !selection.earlierSample &&
    picks.every((p) => !p.board.stale)
      ? replayWindows(picks)
      : undefined
  return { ...basis, scale, wallets, label: wallets.name, picks, days, observation }
}
type Summary = ReturnType<typeof comparisonView>

export function ReplayWindow({
  summary,
  results,
}: {
  summary: Summary
  results: OutcomesByWallet | undefined
}) {
  const { days: period, choose: setPeriod } = summary.observation
  const { options, setOptions } = summary.observation
  if (!summary.days) return null
  const days = period === 14 ? summary.days : replayWindows(summary.picks, period)
  return (
    <>
      <Segments
        label="Comparison view"
        options={{ copy: "Copy results", leader: "Leader history" }}
        value={options.plot}
        onChange={(plot) => setOptions({ ...options, plot })}
      />
      {options.plot === "leader" ? (
        <section className="grid gap-3 text-sm" aria-label="Leader history">
          <p>
            Public cumulative PnL · Each trader’s own observation dates, independent of the copy
            period.
          </p>
          {summary.picks.map(({ row, board }) => {
            const result = observed(board, row, "leader_curve", results)
            return (
              <div key={row.address} className="grid gap-1 border-t pt-2 min-w-0 wrap-anywhere">
                <strong>{summary.label(row)}</strong>
                <ReadingValue id="leader_curve" result={result} />
                <p className="text-caption text-muted-foreground">{result.detail}</p>
                <ObservationSeries rows={result.series} />
              </div>
            )
          })}
        </section>
      ) : (
        <>
          <PeriodChoice days={period} choose={setPeriod} />
          {days ? (
            <MatchingDays
              observation={summary.observation}
              key={period}
              days={days}
              period={period}
              label={summary.label}
            />
          ) : (
            <p role="status">No complete, matching {period}-day replays for this selection.</p>
          )}
        </>
      )}
    </>
  )
}

function MatchingDays({
  observation,
  days,
  period,
  label,
}: {
  observation: Observation
  days: NonNullable<Summary["days"]>
  period: PeriodDays
  label: Summary["label"]
}) {
  const [day, setDay] = useState<number>()
  const { options, setOptions } = observation

  const peak = maximum(days.flatMap((d) => d.series.map(([, v]) => v)))
  const dates = days[0].series
  const omit = options.omit
  return (
    <section aria-label="Recorded copy results" className="border-y py-2 grid gap-1">
      <div className="flex items-center justify-between flex-wrap gap-2">
        <div>
          <h3 className="text-base font-semibold">Recorded replay · Simulated copy PnL · USD</h3>
          <p className="text-caption text-muted-foreground">
            {dates[0][0]} to {dates[period - 1][0]} UTC
          </p>
        </div>
        <Segments
          label="Daily results"
          value={omit ? "omit" : "full"}
          onChange={(view) => setOptions({ ...options, omit: view === "omit" })}
          options={{ full: "All " + period + " days", omit: "Without best day" }}
        />
      </div>
      <div
        className="grid gap-3 @min-[40rem]:grid-flow-col @min-[40rem]:auto-cols-fr"
        aria-live="polite"
      >
        {days.map(({ row, total, without, index, best, series }) => (
          <div key={row.address} className="min-w-0 wrap-anywhere">
            <div className="flex items-baseline flex-wrap justify-between gap-x-2">
              <bdi className="font-semibold">{label(row)}</bdi>
              <strong className="text-xl tabular-nums">
                <MetricValue kind="change" value={omit ? without : total} />
              </strong>
            </div>
            <div
              onPointerMove={(event) => {
                if (event.pointerType === "mouse") {
                  const bounds = event.currentTarget.getBoundingClientRect()
                  setDay(
                    Math.max(
                      0,
                      Math.min(
                        period - 1,
                        Math.floor(((event.clientX - bounds.left) / bounds.width) * period)
                      )
                    )
                  )
                }
              }}
            >
              <DailyBars
                series={series}
                ceiling={peak}
                omit={omit ? index : undefined}
                marker={day}
              />
            </div>
            <p className="text-caption text-muted-foreground">
              {day === undefined ? (
                <>
                  {omit ? "Excluded" : "Best day"} · {series[index][0]} ·{" "}
                  {formatDecimal(best, true)} USD
                </>
              ) : (
                <>
                  {series[day][0]} ·{" "}
                  <MetricValue kind="change" value={series[day][1].replace(/^\+/, "")} /> USD
                  {day === index && (omit ? " · Excluded" : " · Best day")}
                </>
              )}
            </p>
          </div>
        ))}
      </div>
      <div className="flex items-center justify-center gap-1">
        <Button
          size="icon"
          variant="outline"
          aria-label="Previous replay day"
          disabled={day === 0}
          onClick={() => setDay((day ?? period) - 1)}
        >
          <ArrowLeft />
        </Button>
        <Button
          variant="ghost"
          className="min-w-0 px-1 text-center text-caption whitespace-normal"
          onClick={() => setDay(day === undefined ? period - 1 : undefined)}
        >
          {day === undefined ? "Inspect matching days" : "Show best days"}
        </Button>
        <Button
          size="icon"
          variant="outline"
          aria-label="Next replay day"
          disabled={day === period - 1}
          onClick={() => setDay((day ?? -1) + 1)}
        >
          <ArrowRight />
        </Button>
      </div>
      <p className="text-caption text-muted-foreground">
        {omit
          ? period - 1 + " days each. The omitted dates can differ. "
          : "Same dates, starting capital and scale. "}
        Each replay uses its own rules. These results cannot establish a winner.
      </p>
    </section>
  )
}

export function Difference({ summary }: { summary: Summary }) {
  const { first, metric, reason, gap, label, picks } = summary
  if (picks.length < 2) return null
  if (!gap) return <Alert tone="info">No verified difference. {reason}</Alert>
  const loss = gap.bothLosses
  return (
    <div className="rounded-lg bg-spotlight text-spotlight-foreground p-4 wrap-anywhere">
      <p className="font-medium">
        {gap.tied ? (
          "Top results tied"
        ) : (
          <>
            <bdi>{label(gap.first)}</bdi>
            {loss ? " had the smaller loss" : " led by"}
          </>
        )}
      </p>
      <p className="mt-1 mb-1.5 font-semibold text-3xl tabular-nums tracking-tight">
        {loss && !gap.tied && <span className="text-sm tracking-normal">Gap </span>}
        <bdi dir="ltr">{formatDecimal(gap.value)}</bdi>{" "}
        <span className="text-sm font-medium tracking-normal">
          {first.definitions[metric].unit}
        </span>
      </p>
      <p className="text-caption text-spotlight-muted">
        {metricNames[metric]} · {rankingLabel(first, false)}
      </p>
      {picks.length > 2 && !gap.tied && (
        <p className="text-caption">
          Compared with <bdi>{label(gap.next)}</bdi>
        </p>
      )}
    </div>
  )
}

export function ComparisonPreview({
  summary,
  zone,
  dismiss,
  open,
}: {
  summary: Summary
  zone: string
  dismiss: () => void
  open: (button: HTMLButtonElement) => void
}) {
  const { first, scale, label, picks } = summary
  return (
    <section aria-label="Comparison preview" className="grid gap-4 min-w-0">
      <div className="flex items-center justify-between">
        <h2>Compare traders</h2>
        <Button
          id="back-to-trader"
          variant="ghost"
          size="icon"
          aria-label="Return to trader details"
          onClick={dismiss}
        >
          <X />
        </Button>
      </div>
      <div role="status" aria-atomic="true">
        <Difference summary={summary} />
      </div>
      {summary.shared && (
        <p className="text-caption text-muted-foreground">
          Observed {observationTime(first.observed_at, zone)}
        </p>
      )}
      {rankedMetrics(first).map((key) => (
        <div key={key} className="grid gap-3 border-b pb-4">
          <h3 className="text-sm">
            {metricNames[key]} · {first.definitions[key].unit}
          </h3>
          {picks.map(({ row, board }, i) => {
            const amount = chartAmount(row[key]),
              max = scale[key]
            return (
              <div key={row.address} className="min-w-0">
                <div className="flex flex-wrap justify-between gap-1 text-caption wrap-anywhere">
                  <bdi>{label(row)}</bdi>
                  <strong>
                    <MetricValue kind={presentation[key]} value={row[key]} />
                  </strong>
                </div>
                {!summary.shared && (
                  <p className="text-caption text-muted-foreground">
                    {metricNames[board.sort]} · {observationTime(board.observed_at, zone, true)}
                  </p>
                )}
                {max != null && amount != null && (
                  <div className="mt-1 h-1.5 rounded-full bg-muted" aria-hidden>
                    <div
                      className={
                        "h-full rounded-full " +
                        ["bg-primary", "bg-comparison", "bg-muted-foreground"][i]
                      }
                      style={{ width: (amount / max) * 100 + "%" }}
                    />
                  </div>
                )}
              </div>
            )
          })}
        </div>
      ))}
      <p className="text-caption text-muted-foreground">
        {Object.keys(scale).length > 0 && "Bars compare values within each measure. "}Rank alone
        cannot establish copy suitability.
      </p>
      <Button
        id="review-comparison"
        className="w-full"
        onClick={(event) => open(event.currentTarget)}
      >
        View full comparison <ArrowRight />
      </Button>
    </section>
  )
}
