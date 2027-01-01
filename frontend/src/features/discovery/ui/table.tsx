import { useId, type CSSProperties } from "react"
import {
  visible,
  type FieldId,
  type Reading,
  type Question,
  type TableLayout,
} from "../model/columns"
import { chartAmount } from "@/financial/decimal"

// Widths, headings and drop order follow the approved table. User widths and
// the sorted field take precedence over fitting a preset into the viewport.
const sizes = {
  wallet: ["Trader", "Trader", 210, 204, 199],
  priority: ["Priority", "Priority", 76, 70, 65],
  realized: ["Lifetime PnL", "Lifetime", 100, 88, 82],
  leader_curve: ["PnL trend", "Trend", 106, 96, 86],
  copy_net: ["Copy PnL", "Copy PnL", 113, 111, 105],
  daily_copy: ["Daily · 14D", "Daily · 14D", 98, 88, 80],
  copy_wins: ["Win rate", "Win rate", 74, 65, 61],
  profit_gap: ["Profit gap", "Gap", 78, 58, 55],
  profit_factor: ["Profit factor", "Factor", 90, 56, 52],
  active_days: ["Active days", "Days", 52, 46, 43],
  recent_net: ["Recent PnL", "Rec. PnL", 94, 85, 78],
  recent_wins: ["Recent wins", "Rec. wins", 92, 69, 62],
  recent_gap: ["Recent gap", "Rec. gap", 86, 64, 60],
  markets: ["Markets", "Markets", 69, 61, 58],
  turnover_return: ["PnL / turnover", "PnL / vol.", 76, 72, 69],
  average_buy: ["Avg. buy", "Avg. buy", 76, 65, 62],
  opposite_inventory: ["Two-sided", "2-sided", 87, 62, 55],
} as const
const drop: Partial<Record<Question, FieldId[]>> = {
  overview: [
    "average_buy",
    "turnover_return",
    "active_days",
    "markets",
    "profit_factor",
    "profit_gap",
    "daily_copy",
  ],
  copy: ["recent_gap", "recent_wins", "markets", "profit_factor", "daily_copy"],
  risk: ["active_days", "recent_gap", "average_buy", "markets", "turnover_return"],
}
export function columnsFor(
  layout: TableLayout,
  question: Question,
  advanced: boolean,
  available: number
) {
  const fields: FieldId[] = advanced
    ? visible(layout)
    : ["wallet", "priority", "leader_curve", "copy_net", "copy_wins", "markets"]
  if (advanced && layout.pinned && layout.pinned !== "wallet" && fields.includes(layout.pinned)) {
    fields.splice(fields.indexOf(layout.pinned), 1)
    fields.splice(1, 0, layout.pinned)
  }
  const required = (index: 2 | 3 | 4) =>
    fields.reduce((sum, id) => sum + (layout.widths[id] ?? sizes[id][index]), 42)
  const narrow = required(2) > available
  const tight =
    advanced && (question === "personal" || question === "all") && required(3) > available
  const index = tight ? 4 : narrow ? 3 : 2
  for (const field of advanced ? (drop[question] ?? []) : (["markets"] as FieldId[])) {
    if (required(index) <= available) break
    if (field !== layout.sort && field !== layout.pinned && fields.includes(field))
      fields.splice(fields.indexOf(field), 1)
  }
  return {
    extra: fields.filter((id) => id !== "wallet"),
    width: required(index),
    style: tight ? "narrow tight" : narrow ? "narrow" : "",
    size: (id: FieldId) => layout.widths[id] ?? sizes[id][index],
    label: (id: FieldId) =>
      sizes[id][narrow || id === "active_days" || id === "turnover_return" ? 1 : 0],
  }
}
export function Rank({ value: n }: { value?: number | null }) {
  if (n == null) return "—"
  if (n > 3 || n < 1) return n
  return (
    <span className={"rank rank" + n}>
      {n}
      <svg aria-hidden="true" viewBox="0 0 34 24">
        {[0, 1].map((i) => (
          <g key={i} fill="currentColor" transform={i ? "translate(34 0) scale(-1 1)" : undefined}>
            <path d="M4 10Q1 8 4 3Q6 7 4 10M5 15Q0 14 1 9Q5 11 5 15M8 19Q3 19 2 15Q7 15 8 19M13 21Q8 24 6 20Q10 19 13 21M6 14Q4 10 8 8Q9 11 6 14M9 18Q6 14 10 13Q11 16 9 18" />
          </g>
        ))}
      </svg>
    </span>
  )
}

function tone(n: number) {
  return n > 0 ? "gain" : n < 0 ? "loss" : ""
}
function Mini({ values: v, bar }: { values: number[]; bar: boolean }) {
  const gid = useId(),
    w = bar ? 100 : 121
  const lo = Math.min(0, ...v),
    hi = Math.max(0, ...v)
  const y = (n: number) => +(34 - ((n - lo) / (hi - lo || 1)) * 30).toFixed(2),
    z = y(0)
  const pts = v
    .map((p, i) => (2 + ((w - 6) * i) / (v.length - 1)).toFixed(1) + "," + y(p))
    .join(" ")
  const last = v.at(-1)!
  return (
    <span className={"mini " + (bar ? "bars" : tone(last - v[0]))}>
      <svg viewBox={"0 0 " + w + " 38"} preserveAspectRatio="none" aria-hidden="true">
        {bar ? (
          <>
            <path d={"M0 " + z + "H100"} stroke="var(--line2)" />
            {v.map((p, i) => (
              <rect
                key={i}
                x={1 + i * 7.1}
                width="4.85"
                y={p >= 0 ? Math.min(z - 1.6, y(p)) : z + 0.4}
                height={p === 0 ? 0 : Math.max(1.6, Math.abs(y(p) - z))}
                fill="currentColor"
                className={tone(p)}
                rx="1"
              />
            ))}
          </>
        ) : (
          <>
            <defs>
              <linearGradient id={gid} x2="0" y2="1">
                <stop stopColor="currentColor" stopOpacity=".24" />
                <stop offset="1" stopColor="currentColor" stopOpacity=".005" />
              </linearGradient>
            </defs>
            <polygon points={"2,38 " + pts + " " + (w - 4) + ",38"} fill={"url(#" + gid + ")"} />
            <polyline
              points={pts}
              fill="none"
              stroke="currentColor"
              strokeWidth="1.55"
              strokeLinecap="round"
              strokeLinejoin="round"
              vectorEffect="non-scaling-stroke"
            />
            <circle cx={w - 4} cy={y(last)} r="2.25" fill="currentColor" />
          </>
        )}
      </svg>
    </span>
  )
}
export function ReadingValue({ reading: r, field }: { reading: Reading; field: FieldId }) {
  const series = r.series?.map(([, value]) => chartAmount(value))
  const bar = field === "daily_copy"
  if (
    series &&
    series.length > 1 &&
    (!bar || series.length === 14) &&
    series.every((v): v is number => v !== null)
  )
    return <Mini values={series} bar={bar} />
  if (r.value === undefined) return <span className="missing">—</span>
  const n = chartAmount(r.value)
  if (field === "priority" && n !== null && n >= 0 && n <= 100)
    return (
      <span className="gauge">
        <svg viewBox="0 0 36 36" aria-hidden="true">
          <circle cx="18" cy="18" r="15.7" stroke="var(--line2)" />
          <circle
            cx="18"
            cy="18"
            r="15.7"
            stroke="var(--sky)"
            pathLength="100"
            strokeDasharray={n + " 100"}
            transform="rotate(-90 18 18)"
            strokeLinecap="round"
          />
        </svg>
        {Math.round(n)}
      </span>
    )
  if (field === "copy_wins" && n !== null && n >= 0 && n <= 100)
    return (
      <span className="win">
        {r.value}%<i style={{ "--pct": n + "%" } as CSSProperties} />
      </span>
    )
  const unit = r.unit?.startsWith("%") ? "%" : r.unit?.startsWith("×") ? "×" : ""
  const signed = ["realized", "copy_net", "recent_net", "turnover_return"].includes(field)
  return (
    <bdi className={signed && n !== null ? tone(n) : ""}>
      {r.value}
      {unit}
    </bdi>
  )
}
