import { utc } from "@/platform/format/time"
import { useState, type ReactNode } from "react"
import { Bar, ComposedChart, CartesianGrid, Line, ReferenceLine, XAxis, YAxis } from "recharts"
import { ChartContainer } from "@/components/ui/chart"
import { ChoiceMenu } from "@/components/controls"
import { Button } from "@/components/ui/button"
import { MetricValue } from "@/financial/values"
import { chartAmount, shortTick } from "@/financial/decimal"
import { ArrowLeft, ArrowRight } from "lucide-react"
type Day = { date: string; value: string | null; source?: string; evidence?: ReactNode }
type Track = { name: string; points: Day[] }

export default function HistoryChart({
  series,
  kind,
}: {
  series: Track[]
  kind: "Daily copy PnL" | "Leader PnL history"
}) {
  const [chosen, select] = useState<string>()
  const [radius, zoom] = useState("all")
  const daily = kind === "Daily copy PnL"
  const unit = daily ? "USD" : "USDC"
  const map = series.map((s) => new Map(s.points.map((p) => [p.date, p])))
  const dates = [...new Set(map.flatMap((m) => Array.from(m.keys())))].sort()
  const first = Date.parse(dates[0]),
    end = Date.parse(dates.at(-1)!)
  if (
    !dates.length ||
    !Number.isFinite(first) ||
    !Number.isFinite(end) ||
    end - first > 35 * 86400000 ||
    map.some((m, i) => m.size !== series[i].points.length)
  )
    return <p>Cannot verify a single daily series. Inspect the dated observations below.</p>
  const days = Array.from({ length: 1 + (end - first) / 86400000 }, (_, i) =>
    utc(first + i * 86400000, "iso").slice(0, 10)
  )
  const current = chosen && days.includes(chosen) ? chosen : days.at(-1)!
  const index = days.indexOf(current)
  const center = radius === "all" ? days.length : Number(radius)
  const window = days.slice(Math.max(0, index - center), index + center + 1)
  const data = window.map((date) => ({
    date,
    ...Object.fromEntries(
      map.map((m, i) => ["value" + i, chartAmount(m.get(date)?.value ?? null)])
    ),
  }))
  const gaps = window.filter((d) => map.some((m) => m.get(d)?.value == null))
  const allMissing = window.every((d) => map.every((m) => m.get(d)?.value == null))
  const move = (offset: number) =>
    select(days[Math.min(days.length - 1, Math.max(0, index + offset))])
  return (
    <section aria-label={kind} className="my-2 grid gap-2 min-w-0 wrap-anywhere">
      <div className="flex items-center justify-between flex-wrap gap-1">
        <strong>
          {kind} · {unit}
        </strong>
        <ChoiceMenu
          label="Chart range"
          value={radius}
          options={{ all: "Full period", "3": "±3 days", "1": "±1 day" }}
          onChange={zoom}
        />
      </div>
      <div className="flex items-center justify-between gap-1 text-caption tabular-nums">
        <Button
          variant="outline"
          aria-label="Previous UTC day"
          size="icon"
          disabled={index === 0}
          onClick={() => move(-1)}
        >
          <ArrowLeft />
        </Button>
        <strong>{current} UTC</strong>
        <Button
          variant="outline"
          aria-label="Next UTC day"
          size="icon"
          disabled={index === days.length - 1}
          onClick={() => move(1)}
        >
          <ArrowRight />
        </Button>
      </div>
      {chosen && chosen !== current && (
        <p role="status">Selected day left this series. Showing latest.</p>
      )}
      <div className="grid grid-flow-col auto-cols-fr gap-2" role="status">
        {series.map((s, i) => {
          const p = map[i].get(current)
          return (
            <div key={s.name} className="min-w-0">
              <span className="text-caption">
                {i ? "B" : "A"} · {s.name}
              </span>
              <p className="tabular-nums font-medium text-lg">
                {p?.value != null ? (
                  <>
                    <MetricValue kind="change" value={p.value} /> {unit}
                  </>
                ) : (
                  "Missing"
                )}
              </p>
              {p?.source && <small>{p.source}</small>}
              {p?.evidence}
            </div>
          )
        })}
      </div>
      {allMissing ? (
        <p>No verified values in this range.</p>
      ) : (
        <ChartContainer
          className="h-44 w-full"
          role="group"
          aria-label={kind + " in " + unit + ", select a day"}
          onKeyDown={(event) => {
            if (event.key === "ArrowLeft" || event.key === "ArrowRight") {
              event.preventDefault()
              move(event.key === "ArrowLeft" ? -1 : 1)
            }
          }}
        >
          <ComposedChart
            accessibilityLayer
            data={data}
            margin={{ top: 8, right: 8, left: 0, bottom: 0 }}
            onClick={(state) => {
              if (state.activeTooltipIndex != null) {
                const point = window[Number(state.activeTooltipIndex)]
                if (point) select(point)
              }
            }}
          >
            <CartesianGrid vertical={false} stroke="var(--border)" />
            <YAxis
              width="auto"
              tickFormatter={(v) => shortTick.format(v)}
              tickLine={false}
              axisLine={false}
              domain={["auto", "auto"]}
            />
            <XAxis
              dataKey="date"
              tickLine={false}
              tickFormatter={(d: string) => d.slice(5)}
              minTickGap={20}
            />
            <ReferenceLine y={0} stroke="var(--muted-foreground)" />
            {series.map((s, i) =>
              daily ? (
                <Bar
                  key={s.name}
                  dataKey={"value" + i}
                  name={s.name}
                  fill={i ? "var(--muted-foreground)" : "var(--primary)"}
                  isAnimationActive={false}
                />
              ) : (
                <Line
                  key={s.name}
                  type="linear"
                  dataKey={"value" + i}
                  name={s.name}
                  dot={{ r: 2 }}
                  stroke="var(--primary)"
                  strokeWidth={2}
                  connectNulls={false}
                  isAnimationActive={false}
                />
              )
            )}
            <ReferenceLine x={current} stroke="var(--foreground)" strokeWidth={2} />
          </ComposedChart>
        </ChartContainer>
      )}
      <p className="text-caption text-muted-foreground">
        {window[0]} – {window.at(-1)} UTC · {window.length - gaps.length}/{window.length} days
        covered. {gaps.length > 0 && "Missing on " + gaps.join(", ")}{" "}
        {daily
          ? "Daily equity change net of flows."
          : "Cumulative realized results. Gaps remain unconnected."}
      </p>
    </section>
  )
}
