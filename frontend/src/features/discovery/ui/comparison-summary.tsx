import { observationTime } from "@/platform/format/time"
import { Button } from "@/components/ui/button"
import { Alert } from "@/components/ui/alert"
import { nameOf, walletSet } from "@/domain/wallet"
import { chartAmount, formatDecimal } from "@/financial/decimal"
import { MetricValue } from "@/financial/values"
import { X, ArrowRight } from "lucide-react"
import { metricOptions, metricNames, presentation, type Board } from "../model/markets"
import { rankingLabel } from "../model/scope"
import { assessComparison, type Selection } from "../state/comparison"

export type Measures = Partial<Record<Board["sort"], number>>
export function comparisonView(selection: Selection, board: Board, blocked: boolean) {
  const basis = assessComparison(selection, board, blocked)
  const { picks } = selection
  const scale: Measures = {}
  if (basis.gap) {
    for (const key of metricOptions(basis.first.family)) {
      const amounts = picks.map(({ row }) => chartAmount(row[key]))
      if (amounts.every((v): v is number => v !== null && v >= 0)) {
        const max = Math.max(...amounts)
        if (max > 0 && amounts.filter((v) => v === max).length === 1) scale[key] = max
      }
    }
  }
  const wallets = walletSet(picks.map((p) => p.row.address))
  function label(row: Board["rows"][number]) {
    const name = nameOf(row)
    return picks.some((p) => p.row.address !== row.address && nameOf(p.row) === name)
      ? name + " · " + wallets.short(row.address)
      : name
  }
  return { ...basis, scale, wallets, label, picks }
}
type Summary = ReturnType<typeof comparisonView>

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
  const { first, metric, scale, label, picks } = summary
  return (
    <section aria-label="Comparison preview" className="grid gap-4 min-w-0">
      <div className="flex items-center justify-between">
        <h2>Compare traders</h2>
        <Button variant="ghost" size="icon" aria-label="Return to trader details" onClick={dismiss}>
          <X />
        </Button>
      </div>
      <Difference summary={summary} />
      {summary.shared && (
        <p className="text-caption text-muted-foreground">
          Observed {observationTime(first.observed_at, zone)}
        </p>
      )}
      {metricOptions(first.family)
        .toSorted((a, b) => Number(b === metric) - Number(a === metric))
        .map((key) => (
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
        Rank alone cannot establish copy suitability.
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
