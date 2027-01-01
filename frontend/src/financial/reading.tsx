import { useId } from "react"
import { formatDecimal } from "./decimal"
import { canScale, sourceUnit, trySignedScale } from "@/domain/amounts"
import { instant } from "@/domain/instant"
import { fields, type FieldId, type Reading } from "@/domain/study"

function magnitude(n: bigint) {
  return n < 0n ? -n : n
}

function peakOf(peak: bigint, value?: bigint) {
  const next = magnitude(value ?? 0n)
  return next > peak ? next : peak
}
export function maximum(values: (string | null)[]) {
  return values.reduce((peak, value) => peakOf(peak, trySignedScale(value)), 0n)
}

// Project a bounded ratio only after doing the subtraction in exact units.
function ratio(n: bigint, d: bigint) {
  return d === 0n ? 0 : Number((n * 10000n) / d) / 10000
}

export function ValueBar({
  value,
  peak,
  change,
  rate = false,
}: {
  value: string | null
  peak: bigint
  change?: boolean
  rate?: boolean
}) {
  if (!peak) return null
  const n = trySignedScale(value)
  if (n === undefined) return null
  const tone = rate ? "bg-accent-blue" : !change ? "bg-primary" : n < 0n ? "bg-loss" : "bg-gain"
  return (
    <span
      aria-hidden
      data-value-bar=""
      className={
        "ms-auto mt-1 flex h-[3px] overflow-hidden rounded-full " +
        (rate ? "max-w-[2.625rem] bg-divider" : "max-w-24 bg-muted")
      }
    >
      <span
        className={"rounded-full opacity-90 " + tone}
        style={{ width: ratio(magnitude(n), peak) * 100 + "%" }}
      />
    </span>
  )
}

type Series = NonNullable<Reading["series"]>

export function DailyBars({
  series,
  ceiling,
  omit,
  marker,
}: {
  series: Series
  ceiling?: bigint
  omit?: number
  marker?: number
}) {
  const values = series.map(([, v]) => trySignedScale(v.replace(/^\+/, "")))
  const peak = ceiling ?? values.reduce<bigint>(peakOf, 0n)
  return (
    <svg
      aria-hidden
      viewBox={"0 0 " + series.length * 6 + " 32"}
      className={ceiling !== undefined ? "w-full h-14" : "ms-auto size-full max-w-36 h-9"}
      preserveAspectRatio="none"
    >
      {marker !== undefined && (
        <rect x={6 * marker} width={6} height={32} className="fill-primary" opacity=".23" />
      )}
      <path d={"M0 16H" + series.length * 6} stroke="currentColor" opacity=".22" />
      {values.map((n, i) => {
        const x = i * 6 + 1
        if (n === undefined)
          return (
            <path
              key={i}
              d={"M" + x + " 18l4 -4"}
              stroke="currentColor"
              className="text-muted-foreground"
            />
          )
        const height = Math.max(1, ratio(magnitude(n), peak) * 15)
        return (
          <rect
            key={i}
            x={x}
            y={n > 0n ? 16 - height : 16}
            width={4}
            height={height}
            rx={0.75}
            opacity={omit === i ? 0.15 : marker === undefined || marker === i ? 1 : 0.6}
            className={n < 0n ? "fill-loss" : n > 0n ? "fill-gain" : "fill-muted-foreground"}
          />
        )
      })}
    </svg>
  )
}

export function trendPosition(series: Series, index: number) {
  const start = instant(series[0][0]),
    end = instant(series.at(-1)![0]),
    at = instant(series[index][0])
  if (start === undefined || end === undefined || end <= start || at === undefined) return undefined
  return (1 + ratio(at - start, end - start) * 94) / 96
}

function Trend({ series }: { series: Series }) {
  const gradient = useId()
  const t = series.map(([at]) => instant(at))
  const begin = t[0],
    end = t.at(-1)
  if (begin === undefined || end === undefined || begin >= end) return null
  const points = series.map(([, v]) => trySignedScale(v))
  const valid = points.filter((v) => v !== undefined)
  if (valid.length < 2) return null
  const min = valid.reduce((a, b) => (a < b ? a : b))
  const max = valid.reduce((a, b) => (a > b ? a : b))
  const position = (n: bigint) => (min === max ? 16 : 29 - ratio(n - min, max - min) * 26)
  const latest = points.at(-1)
  const path = points
    .map((n, i) => {
      const at = t[i]
      if (n === undefined || at === undefined) return ""
      const x = trendPosition(series, i)! * 96
      const y = position(n)
      return (points[i - 1] === undefined ? "M" : "L") + x + " " + y
    })
    .join(" ")
  return (
    <svg
      aria-hidden
      className="ms-auto size-full max-w-36 h-9"
      viewBox="0 0 96 32"
      preserveAspectRatio="none"
    >
      {points.every((v) => v !== undefined) && (
        <>
          <defs>
            <linearGradient id={gradient} x1="0%" y1="0%" x2="0%" y2="100%">
              <stop offset="0%" stopColor="currentColor" stopOpacity=".30" />
              <stop offset="100%" stopColor="currentColor" stopOpacity="0" />
            </linearGradient>
          </defs>
          <path d={path + " L95 32 L1 32 Z"} fill={"url(#" + gradient + ")"} />
        </>
      )}
      <path
        d={path}
        fill="none"
        stroke="currentColor"
        strokeWidth="1.4"
        strokeLinejoin="round"
        strokeLinecap="round"
        vectorEffect="non-scaling-stroke"
      />
      {latest !== undefined && <circle cx="95" cy={position(latest)} r="1.5" fill="currentColor" />}
    </svg>
  )
}

// Only shorten scan labels. Inspection, assistive text and sort keep the exact value.
function scanLabel(raw: string, n: bigint, signed: boolean, average = false) {
  const scale = sourceUnit
  const abs = magnitude(n)
  const prefix = n < 0n ? "−" : signed && abs ? "+" : ""
  const places =
    abs >= 1000n * scale
      ? abs >= 1_000_000_000n * scale
        ? 9
        : abs >= 1_000_000n * scale
          ? 6
          : 3
      : 0
  if (!places && !average) return formatDecimal(raw, signed && !!abs)
  if (places === 3 && abs >= 100_000n * scale) {
    const tenths = (abs + 50n * scale) / (100n * scale)
    return prefix + String(tenths / 10n) + "." + String(tenths % 10n) + "K"
  }
  const divisor = (scale * 10n ** BigInt(places)) / 100n
  const cents = (abs + divisor / 2n) / divisor
  if (!cents && abs) return formatDecimal(raw, signed)
  const suffix = places === 9 ? "B" : places === 6 ? "M" : places === 3 ? "K" : ""
  return prefix + String(cents / 100n) + "." + String(cents % 100n).padStart(2, "0") + suffix
}

function scoreLabel(n: bigint) {
  const tenths = (n * 10n + sourceUnit / 2n) / sourceUnit
  return String(tenths / 10n) + (tenths % 10n ? "." + String(tenths % 10n) : "")
}

export function directional(id: FieldId) {
  return [
    "realized",
    "leader_curve",
    "daily_copy",
    "copy_net",
    "recent_net",
    "turnover_return",
  ].includes(id)
}

export function ReadingValue({
  id,
  result,
  dense = false,
  supporting = false,
}: {
  id: FieldId
  result: Reading
  dense?: boolean
  supporting?: boolean
}) {
  const { value, series, unit } = result
  const score = id === "priority"
  const rate = id === "copy_wins" || id === "recent_wins"
  const chart = series && (id === "leader_curve" || id === "daily_copy")
  const amount = directional(id)
  const percentage = unit?.startsWith("%")
  const signed = amount && value && /[1-9]/.test(value)
  const tone = signed ? (value.startsWith("-") ? "text-loss" : "text-gain") : ""
  const label =
    fields[id][0] +
    " · " +
    (value === undefined ? "Unavailable" : value + " " + (unit ?? "")) +
    " · " +
    result.detail +
    (id === "leader_curve" && series?.length
      ? " · " + series[0][0] + " to " + series.at(-1)![0]
      : "")
  const compact = dense && !unit?.includes("test simulation")
  const raw = value?.replace(/^\+/, "")
  const shorten = compact && (score || amount || id === "average_buy")
  const n = shorten ? trySignedScale(raw) : undefined
  const ring =
    score && n !== undefined
      ? Math.min(100, Math.max(0, ratio(n, 100n * sourceUnit) * 100))
      : undefined
  // Show comparable tenths for exact whole rates. Never round a finer observation.
  const unpadded = raw?.replace(/(\.\d*?[1-9])0+$/, "$1").replace(/\.0+$/, "")
  const digits =
    raw && !unit?.includes("test simulation") && (shorten ? n !== undefined : canScale(raw))
      ? percentage || score
        ? score && ring !== undefined && ring >= 0.1 && ring <= 99.9
          ? scoreLabel(n!)
          : compact && signed
            ? formatDecimal(unpadded!, true)
            : compact && rate && !unpadded?.includes(".")
              ? unpadded + ".0"
              : unpadded
        : amount || id === "average_buy"
          ? compact
            ? scanLabel(raw, n!, !!signed, id === "average_buy")
            : formatDecimal(raw, !!signed)
          : value
      : value
  const text =
    compact && unit === "USD" && (id === "copy_net" || id === "recent_net")
      ? digits?.replace(/^([+−-]?)/, (_, sign: string) => sign + "$")
      : digits
  const number =
    value === undefined ? (
      <span className="text-muted-foreground font-normal">
        <span aria-hidden>—</span>
        <span className="sr-only">Unavailable</span>
      </span>
    ) : (
      <span className="tabular-nums">
        {text !== value ? (
          <>
            <span aria-hidden>{text}</span>
            <span className="sr-only">{value}</span>
          </>
        ) : (
          value
        )}
      </span>
    )
  return (
    <span
      title={label}
      data-reading={id}
      className={
        "block min-w-0 tabular-nums wrap-anywhere leading-snug " +
        (compact && text && (text.length >= 8 || (percentage && text.length >= 6))
          ? "text-xs "
          : "") +
        tone
      }
    >
      {chart && (
        <span className="relative block ms-auto max-w-36" data-plot="">
          {id === "daily_copy" ? <DailyBars series={series} /> : <Trend series={series} />}
          <span
            aria-hidden
            data-guide=""
            hidden
            className="absolute inset-y-0 w-0.5 -translate-x-1/2 bg-primary pointer-events-none rounded-full"
          />
        </span>
      )}
      <span
        className={
          chart && compact
            ? "sr-only"
            : ring !== undefined
              ? "relative inline-grid place-items-center size-[2.125rem] text-[0.6875rem] font-medium tracking-tight"
              : score && value
                ? "inline-grid place-items-center min-h-10 min-w-10 px-1 rounded-full border border-primary/50 bg-picked text-xs font-semibold"
                : supporting
                  ? "font-normal"
                  : amount
                    ? "font-semibold"
                    : "font-medium"
        }
      >
        {ring !== undefined && (
          <svg
            aria-hidden
            viewBox="0 0 42 42"
            className="absolute inset-0 size-full -rotate-90"
            fill="none"
            strokeWidth="2.5"
          >
            <circle cx="21" cy="21" r="19" className="stroke-muted" />
            <circle
              cx="21"
              cy="21"
              r="19"
              pathLength="100"
              strokeDasharray={ring + " 100"}
              className="stroke-primary"
            />
          </svg>
        )}
        {number}
        {compact && value && percentage && <span aria-hidden>%</span>}
        {compact && value && unit === "×" && <span aria-hidden>×</span>}
      </span>
      {value && rate && !supporting && <ValueBar rate value={value} peak={100n * sourceUnit} />}
      {unit && (
        <small className={compact ? "sr-only" : "block text-xs text-muted-foreground"}>
          {unit}
        </small>
      )}
    </span>
  )
}
