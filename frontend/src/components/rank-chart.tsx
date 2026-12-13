import { useState } from "react"
import { Bar, BarChart, CartesianGrid, ReferenceLine, XAxis, YAxis } from "recharts"
import { ChartContainer, ChartTooltip } from "@/components/ui/chart"
import { Segments } from "@/components/controls"
import { amount, metrics, nameOf, type Board, type Metric, type Trader } from "@/research"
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
      fill: row.address === active ? "var(--primary)" : "var(--plot-bar)",
    }
  })
  const missing = points.filter((p) => p.amount === null).length
  return (
    <section className="rank-chart">
      <div className="panel-title">
        <h2>Rank profile</h2>
        {board.family !== "combos" ? (
          <Segments label="Chart metric" value={metric} options={metrics} onChange={setMetric} />
        ) : (
          <span>PnL</span>
        )}
      </div>
      <p className="caption">
        {metrics[metric]} in {def.unit} · This page only
      </p>
      {missing === points.length ? (
        <p className="note">No values to plot for this page.</p>
      ) : (
        <ChartContainer
          className="plot"
          role="group"
          aria-label={
            metrics[metric] + " in " + def.unit + " by rank. Exact values in the rankings table."
          }
          config={{ amount: { label: metrics[metric] } }}
        >
          <BarChart
            data={points}
            margin={{ top: 8, right: 1, left: 0, bottom: 0 }}
            barCategoryGap="16%"
            accessibilityLayer
          >
            <CartesianGrid vertical={false} stroke="var(--border)" strokeDasharray="3 4" />
            <YAxis
              axisLine={false}
              tick={{ fill: "var(--muted-foreground)" }}
              tickLine={false}
              tickMargin={7}
              width={49}
              tickFormatter={(v) => shortTick.format(v)}
              tickCount={5}
            />
            <XAxis
              dataKey="rank"
              tick={{ fill: "var(--muted-foreground)" }}
              tickLine={false}
              axisLine={false}
              tickMargin={9}
              minTickGap={3}
            />
            <ChartTooltip
              cursor={{ fill: "var(--muted)" }}
              isAnimationActive={false}
              content={({ active, payload }) => {
                const point = payload?.[0]?.payload as (typeof points)[number] | undefined
                if (!active || !point) return null
                return (
                  <div className="chart-tip">
                    <strong>{nameOf(point.row)}</strong>
                    <div>
                      {amount(point.value, metric === "pnl")} {def.unit}
                    </div>
                  </div>
                )
              }}
            />
            <ReferenceLine y={0} stroke="var(--plot-axis)" />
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
      <div className="chart-key">
        <span>
          <i />
          Inspecting rank {points.find((p) => p.row.address === active)?.rank}
        </span>
        <span>Rank by {metrics[board.sort]}</span>
      </div>
      {missing > 0 && (
        <p className="caption">{missing} missing or unplottable. Gaps are not zero.</p>
      )}
    </section>
  )
}
