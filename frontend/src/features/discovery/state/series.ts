import { differenceText, trySignedScale } from "@/domain/amounts"
import { signed } from "@/domain/follower"
import { instant } from "@/domain/instant"
import { dailyWindow, recordedWindow, replayWindows, type Reading } from "../model/columns"
import { traderIdentities } from "../model/markets"
import type { Selection } from "./comparison"
import type { FollowerPair } from "./use-closed"
import type { ReplayOptions } from "./collection"

type Data = NonNullable<Reading["series"]>
type Line = {
  label: string
  values: bigint[]
  omitted?: number
  details?: string
  daily?: Data
}

function aligned(curves: Line[], dates: string[], unit: string) {
  const values = curves.flatMap((c) => c.values)
  const low = values.reduce((a, b) => (a < b ? a : b), 0n)
  const high = values.reduce((a, b) => (a > b ? a : b), 0n)
  const span = high - low || 1n
  const y = (n: bigint) => 10 + Number(((high - n) * 15400n) / span) / 100
  const x = (i: number) => 16 + (720 * i) / (dates.length - 1)
  const lines = curves.map((c) => ({
    ...c,
    points: c.values.map((n, i) => x(i) + "," + y(n)).join(" "),
  }))
  return {
    lines,
    unit,
    dates,
    x,
    y,
    zero: y(0n),
    low: differenceText(low),
    high: differenceText(high),
  }
}

export function comparisonPlot(
  picks: Selection["picks"],
  pair: FollowerPair,
  options: ReplayOptions,
  blocked: boolean
) {
  if (
    !picks.length ||
    blocked ||
    picks.some((p) => p.board.stale || p.board.family !== "predictions")
  )
    return
  const names = traderIdentities(picks.map((p) => p.row))
  const labels = picks.map((p) => names.name(p.row))
  const lines: Line[] = []
  if (options.plot === "leader") {
    let dates: string[] = []
    for (const [i, p] of picks.entries()) {
      const history = pair.results.get(p.row.address)?.leader_curve
      const series = history?.series
      if (!history?.value || !series || series.length < 2) return
      if (!i) dates = series.map(([date]) => date)
      if (dates.length !== series.length) return
      const values: bigint[] = []
      for (const [j, [date, raw]] of series.entries()) {
        const n = trySignedScale(raw.replace(/^\+/, ""))
        if (n === undefined || instant(date) === undefined || instant(date) !== instant(dates[j]))
          return
        values.push(n)
      }
      const start = values[0]
      lines.push({
        label: labels[i],
        values: values.map((n) => n - start),
        details: history.detail,
      })
    }
    return aligned(lines, dates, "USDC")
  }
  // Never combine a linked Shadow journal and a recorded replay.
  const archived = picks.length === 1 ? [recordedWindow(picks[0], 14)] : replayWindows(picks)
  if (pair.dates && (!pair.compatible || picks.length !== 2)) return
  let dates: string[] = []
  for (const [i, p] of picks.entries()) {
    const days = pair.dates
      ? dailyWindow(pair.results.get(p.row.address)?.daily_copy?.series)
      : archived?.[i]
    if (!days) return
    if (!i) dates = days.series.map(([day]) => day)
    if (days.series.some(([day], index) => day !== dates[index])) return
    if (pair.dates && (dates[0] !== pair.dates.from || dates[13] !== pair.dates.through)) return
    const values = [0n]
    const omitted = options.omit ? days.index : undefined
    for (const [j, [, change]] of days.series.entries()) {
      const n = trySignedScale(change.replace(/^\+/, ""))
      if (n === undefined) return
      values.push(values[j] + (omitted === j ? 0n : n))
    }
    lines.push({
      label: labels[i],
      values,
      omitted,
      daily: days.series,
      details:
        "Best day " +
        dates[days.index] +
        " · " +
        days.best +
        " USD · Without best day " +
        days.without +
        " USD",
    })
  }
  return aligned(lines, ["Start", ...dates], "USD")
}
// Every bigint from the verified follower ledger is a signed 18-place USD amount.
// Posted journal fee and gross strings preserve their source precision.
export function simulationDetail(value: unknown, field = ""): unknown {
  if (typeof value === "bigint") return signed(value) + " simulated USD"
  if (typeof value === "string") {
    if (field === "rate") return value + "%"
    if (field === "gross" || field === "fee") return value + " simulated USD"
  }
  if (Array.isArray(value)) return value.map((v) => simulationDetail(v))
  if (value && typeof value === "object")
    return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, simulationDetail(v, k)]))
  return value
}
export { differenceText }
