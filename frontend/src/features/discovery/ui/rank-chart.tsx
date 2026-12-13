import { nameOf } from "@/domain/wallet"
import { MetricValue } from "@/financial/values"
import { useState } from "react"
import { Bar, BarChart, CartesianGrid, ReferenceLine, XAxis, YAxis } from "recharts"
import { ChartContainer, ChartTooltip } from "@/components/ui/chart"
import { Segments } from "@/components/controls"
import {
  presentation,
  hasVolume,
  metrics,
  type Board,
  type Metric,
  type Trader,
} from "@/features/discovery/model/markets"
const shortTick = new Intl.NumberFormat("en-US", { notation: "compact", maximumFractionDigits: 1 })

export default function RankChart({
  board,
  active,
  inspect,
}: {
  board: Board
  active: string
  inspect: (row: Trader) => void
}) {
  const [metric, setMetric] = useState<Metric>(board.sort)
  const def = board.definitions[metric]
  const points = board.rows.map((row) => {
    const value = row[metric]
    const projected = value === null ? null : Number(value)
    return {
      row,
      value,
      rank: row.rank ?? "—",
      amount: projected !== null && Number.isFinite(projected) ? projected : null,
      fill: row.address === active ? "var(--part-chart-current)" : "var(--part-chart-bar)",
    }
  })
  const missing = points.filter((p) => p.amount === null).length
  return (
    <section className="border-y py-4 mb-4">
      <div className="flex flex-wrap items-center justify-between gap-1 mb-1">
        <h2>Rank profile</h2>
        {hasVolume(board.family) ? (
          <Segments
            itemClassName="px-2.5 text-compact"
            label="Chart metric"
            value={metric}
            options={metrics}
            onChange={setMetric}
          />
        ) : (
          <span>{metrics[metric]}</span>
        )}
      </div>
      <p className="text-caption text-muted-foreground">
        {metrics[metric]} in {def.unit} · This page only
      </p>
      {missing === points.length ? (
        <p className="text-caption text-muted-foreground">No values to plot for this page.</p>
      ) : (
        <ChartContainer
          className="w-full h-[clamp(11.25rem,14vw,14rem)] max-[960px]:h-48 my-4"
          role="group"
          aria-label={
            metrics[metric] + " in " + def.unit + " by rank. Exact values in the rankings table."
          }
        >
          <BarChart
            data={points}
            margin={{ top: 8, right: 16, left: 4, bottom: 0 }}
            barCategoryGap="16%"
            accessibilityLayer
          >
            <CartesianGrid vertical={false} stroke="var(--border)" strokeDasharray="3 4" />
            <YAxis
              axisLine={false}
              tick={{ fill: "var(--muted-foreground)" }}
              tickLine={false}
              tickMargin={7}
              width="auto"
              tickFormatter={(v) => shortTick.format(v)}
              tickCount={5}
            />
            <XAxis
              dataKey="rank"
              height="auto"
              interval="preserveStart"
              tick={{ fill: "var(--muted-foreground)" }}
              tickLine={false}
              axisLine={false}
              tickMargin={9}
              minTickGap={8}
            />
            <ChartTooltip
              cursor={{ fill: "var(--muted)" }}
              isAnimationActive={false}
              content={({ active, payload }) => {
                const point = payload?.[0]?.payload as (typeof points)[number] | undefined
                if (!active || !point) return null
                return (
                  <div className="rounded-lg border bg-popover shadow-panel text-popover-foreground max-w-56 px-3 py-2 wrap-anywhere text-caption">
                    <strong>{nameOf(point.row)}</strong>
                    <div>
                      <MetricValue kind={presentation[metric]} value={point.value} /> {def.unit}
                    </div>
                  </div>
                )
              }}
            />
            <ReferenceLine y={0} stroke="var(--part-chart-axis)" />
            <Bar
              dataKey="amount"
              radius={[4, 4, 0, 0]}
              isAnimationActive={false}
              maxBarSize={38}
              cursor="pointer"
              onClick={(_, index) => {
                if (points[index]) inspect(points[index].row)
              }}
            />
          </BarChart>
        </ChartContainer>
      )}
      <div className="flex flex-wrap gap-1 items-center justify-between text-xs text-muted-foreground">
        <span>
          <i className="inline-block size-2 me-1.5 rounded-xs bg-(--part-chart-current)" />
          Inspecting rank {points.find((p) => p.row.address === active)?.rank}
        </span>
        <span>Rank by {metrics[board.sort]}</span>
      </div>
      {missing > 0 && (
        <p className="text-caption text-muted-foreground">
          {missing} missing or unplottable. Gaps are not zero.
        </p>
      )}
    </section>
  )
}
