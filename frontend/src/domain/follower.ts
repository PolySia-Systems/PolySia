import { decimal, exact } from "./strategy"
import type { IndependentPeriodSchema, RunExportResponse } from "@/generated/api/types.gen"

const day = 86_400_000
export function completedDays(now: number) {
  const date = (offset: number) => new Date(now - offset * day).toISOString().slice(0, 10)
  return { from: date(14), through: date(1) }
}

export function signed(value: bigint) {
  return (value < 0n ? "-" : "") + decimal(value < 0n ? -value : value, 2)
}

// A balance and a poll answer different questions. Only a chain of complete public
// pages can cover an interval. Polls after a declared gap cannot authorize resumption.
export function dailyEvidence(report: IndependentPeriodSchema, ledger: RunExportResponse) {
  const { period: p, config } = report
  const stop = p.end_exclusive_ms,
    start = p.start_ms
  const cutoff = p.journal_through_seq
  const points = p.equity.boundaries
  if (
    ledger.run !== report.run ||
    "period" in ledger ||
    !cutoff ||
    config.source !== "public" ||
    stop - start !== 14 * day ||
    start % day ||
    points[0]?.at_ms !== start ||
    points.at(-1)?.at_ms !== stop ||
    p.evidence_issue ||
    points.some((pt, i) => pt.at_ms % day || (i > 0 && pt.at_ms <= points[i - 1].at_ms))
  )
    return
  const covered = Array<bigint | undefined>(15)
  const observed = Array<number>(14).fill(0)
  let prior = config.start_ms
  let blocked = false
  let through = 0
  for (const row of ledger.journal) {
    if (row.seq > cutoff) break
    through = row.seq
    const t = row.occurred_ms
    if (
      row.kind === "gap" ||
      row.kind === "pause" ||
      row.kind === "restored_paused" ||
      row.kind === "subscription_stopped" ||
      (row.kind === "public_continuity" && row.evidence.status === "gap")
    ) {
      blocked = true
    } else if (row.kind === "resume") {
      prior = Math.max(t, row.evidence.floor_ms)
      blocked = false
    } else if (row.kind === "public_poll") {
      if (
        t < prior ||
        row.evidence.clipped ||
        row.evidence.floor_ms > prior ||
        t - prior > config.latency_limit_ms
      )
        blocked = true
      if (!blocked && t > start && prior < stop) {
        for (
          let i = Math.max(0, Math.floor((prior - start) / day));
          i < 14 && start + i * day < t;
          i++
        ) {
          const left = start + i * day
          observed[i] += Math.min(t, left + day) - Math.max(left, prior)
        }
      }
      prior = t
    }
  }
  if (through !== cutoff) return
  let index = 0
  for (let i = 0; i < 15; i++) {
    const at = start + i * day
    while (index + 1 < points.length && points[index + 1].at_ms <= at) index++
    const point = points[index]
    if (point.status === "verified flat" && point.equity_usd !== null)
      covered[i] = exact(point.equity_usd) - exact(point.allocation_usd)
  }
  return observed.map((duration, i) => {
    const a = covered[i],
      b = covered[i + 1]
    const date = new Date(start + i * day).toISOString().slice(0, 10)
    if (a === undefined || b === undefined) return { date, gap: "Valuation unavailable" }
    if (duration !== day) return { date, gap: "Observation gap" }
    return { date, net: b - a }
  })
}

export function closedResult(report: IndependentPeriodSchema, ledger: RunExportResponse) {
  const days = dailyEvidence(report, ledger)
  const p = report.period
  if (
    !days ||
    days.some((d) => d.gap) ||
    !p.activity ||
    (p.activity.allocated_usd !== "0" && exact(p.activity.allocated_usd) !== 0n) ||
    p.cash_receipts.missing ||
    !p.decision_summary.filled_orders ||
    p.decision_summary.follower_result_usd === null
  )
    return
  const net = days.reduce((sum, d) => sum + d.net!, 0n)
  const fees = exact(p.activity.fees_usd)
  const printed = p.decision_summary.follower_result_usd
  if (net !== (printed.startsWith("-") ? -exact(printed.slice(1)) : exact(printed))) return
  return { net, fees, gross: net + fees, days }
}
