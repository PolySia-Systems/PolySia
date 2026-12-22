import type { Activation } from "../state/use-rankings"
import { chartAmount, shortTick } from "@/financial/decimal"
import { nameOf } from "@/domain/wallet"
import { MetricValue } from "@/financial/values"
import { useRef, useState } from "react"
import { Bar, BarChart, CartesianGrid, ReferenceLine, XAxis, YAxis } from "recharts"
import { ChartContainer, ChartTooltip } from "@/components/ui/chart"
import { Button } from "@/components/ui/button"
import { rankingLabel } from "../model/scope"
import { observationTime } from "@/platform/format/time"
import { ChoiceMenu, Segments } from "@/components/controls"
import {
  presentation,
  hasVolume,
  metrics,
  type Board,
  type Metric,
  type Trader,
} from "@/features/discovery/model/markets"

export default function RankChart({
  visible,
  position,
  stale,
  refreshing,
  gesture,
  board,
  active,
  inspect,
  expanded,
  toggle,
  returnToList,
}: {
  visible: boolean
  position: (region: HTMLElement | null) => void
  stale: boolean
  refreshing: boolean
  gesture: Activation
  board: Board
  active: string
  inspect: (row: Trader) => void
  expanded: boolean
  toggle?: () => void
  returnToList: () => void
}) {
  const [metric, setMetric] = useState<Metric>(board.sort)
  const pressed = useRef<{ board: Board; address: string; metric: Metric } | null>(null)
  // Retain the metric while comparison occupies the pane. A hidden chart has no size.
  if (!visible) return null
  const overview = !expanded && !!toggle
  const def = board.definitions[metric]
  const current = board.rows.find((row) => row.address === active)
  const choices = Object.fromEntries(
    board.rows.map((row) => [row.address, (row.rank ?? "—") + " · " + nameOf(row)])
  )
  const points = board.rows.map((row) => {
    const value = row[metric]
    return {
      row,
      value,
      rank: row.rank ?? "—",
      address: row.address,
      amount: chartAmount(value),
      fill:
        row.address === active
          ? overview
            ? "var(--spotlight-accent)"
            : "var(--part-chart-current)"
          : "var(--part-chart-bar)",
    }
  })
  const missing = points.filter((p) => p.amount === null).length
  return (
    <section
      tabIndex={-1}
      ref={position}
      aria-label="Rank profile"
      className={
        overview
          ? "pt-1 scroll-mt-3"
          : toggle
            ? "border-t pt-2 scroll-mt-3"
            : "border-b pb-3 mb-3 scroll-mt-3"
      }
    >
      <div className="flex flex-wrap items-center justify-between gap-1 mb-1">
        <h2 className={overview ? "text-sm" : undefined}>Rank profile</h2>
        {toggle ? (
          <Button
            id="expand-chart"
            className="scroll-mt-4 px-2 text-caption"
            variant="ghost"
            onClick={toggle}
          >
            {expanded ? "Restore chart" : "Expand chart"}
          </Button>
        ) : (
          <Button variant="ghost" onClick={returnToList}>
            Back to rankings
          </Button>
        )}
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
      <p
        className={
          overview && !refreshing && !stale ? "sr-only" : "text-caption text-muted-foreground"
        }
      >
        {stale && <strong className="text-warning">Stale · </strong>}
        {refreshing && "Refreshing · "}
        {rankingLabel(board, false)} · {observationTime(board.observed_at, "UTC")}
      </p>
      {current && (
        <div className="flex items-center flex-wrap justify-between gap-2 my-2">
          <ChoiceMenu
            label="Inspect chart trader"
            className="max-w-full whitespace-normal text-start"
            options={choices}
            value={active}
            onChange={(address) => {
              const selected = board.rows.find((row) => row.address === address)
              if (selected) {
                gesture.clearFeedback()
                inspect(selected)
              }
            }}
          />
          <strong className="text-sm">
            <MetricValue kind={presentation[metric]} value={current[metric]} /> {def.unit}
          </strong>
        </div>
      )}
      {gesture.feedback && (
        <p role="status" className="text-warning text-caption">
          {gesture.feedback}
        </p>
      )}
      {missing === points.length ? (
        <p className="text-caption text-muted-foreground">No values to plot for this page.</p>
      ) : (
        <ChartContainer
          className={
            expanded
              ? "w-full h-[clamp(16rem,48svh,32rem)] my-4"
              : overview
                ? "w-full h-36 bg-spotlight rounded-lg pt-1.5 my-1 pe-1"
                : "w-full h-48 my-1"
          }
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
            <CartesianGrid
              vertical={false}
              stroke="var(--border)"
              strokeOpacity={overview ? 0.2 : 1}
              strokeDasharray="3 4"
            />
            <YAxis
              axisLine={false}
              tick={{ fill: overview ? "var(--spotlight-muted)" : "var(--muted-foreground)" }}
              tickLine={false}
              tickMargin={7}
              width="auto"
              tickFormatter={(v) => shortTick.format(v)}
              tickCount={5}
            />
            <XAxis
              dataKey="address"
              tickFormatter={(address) =>
                String(points.find((p) => p.address === address)?.rank ?? "—")
              }
              height="auto"
              interval="preserveStart"
              tick={{ fill: overview ? "var(--spotlight-muted)" : "var(--muted-foreground)" }}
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
            <ReferenceLine
              x={active}
              shape={({ x1, y1, y2 }) => (
                <path
                  aria-hidden="true"
                  data-rank-marker={metric}
                  transform={`translate(${x1} ${Math.max(y1, y2) + 1})`}
                  d="M-5 0 H5 L0 7 Z"
                  fill="currentColor"
                />
              )}
            />
            <ReferenceLine y={0} stroke="var(--part-chart-axis)" />
            <Bar
              dataKey="amount"
              radius={[4, 4, 0, 0]}
              isAnimationActive={false}
              maxBarSize={38}
              cursor="pointer"
              onMouseDown={({ payload }) => {
                pressed.current = { board, address: payload.row.address, metric }
              }}
              onClick={({ payload }, _, event) => {
                const prior = pressed.current
                pressed.current = null
                const row = board.rows.find((r) => r.address === payload?.row.address)
                if (
                  row &&
                  (!event.detail ||
                    (prior?.board === board &&
                      prior.metric === metric &&
                      prior.address === row.address))
                ) {
                  gesture.clearFeedback()
                  inspect(row)
                } else if (prior && row) gesture.reject()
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
      <p
        className={
          overview && metric === board.sort ? "sr-only" : "mt-2 text-caption text-muted-foreground"
        }
      >
        {def.meaning} This comparison cannot predict copy results.
      </p>
      {missing > 0 && (
        <p className="text-caption text-muted-foreground">
          {missing} missing or unplottable. Gaps are not zero.
        </p>
      )}
    </section>
  )
}
