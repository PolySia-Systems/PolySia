import { decimal, exact } from "./amounts"
import type { IndependentPeriodSchema, RunExportResponse } from "@/generated/api/types.gen"

const day = 86_400_000
export function completedDays(now: number) {
  const date = (offset: number) => new Date(now - offset * day).toISOString().slice(0, 10)
  return { from: date(14), through: date(1) }
}

export function signed(value: bigint) {
  return (value < 0n ? "-" : "") + decimal(value < 0n ? -value : value, 2)
}

type JournalRow = RunExportResponse["journal"][number]

// Replay entry state once for both the snapshot and dated coverage. A successful
// poll can establish observation while copying is still held.
export function entryHistory(report?: IndependentPeriodSchema) {
  const window = report && dailyWindow(report)
  const state = { paused: false, gap: false, capacityReached: false, intentLimit: false }
  let hold: string | undefined
  function record(row: JournalRow) {
    if (report && row.seq > (report.period.journal_through_seq ?? 0)) return
    switch (row.kind) {
      case "conflicting_identity":
      case "gap":
        state.gap = true
        hold = row.kind === "gap" ? "Observation gap" : "Conflicting observation identity"
        break
      case "subscription_stopped":
      case "pause":
        state.paused = true
        hold = row.kind === "pause" ? "Entries paused" : "Monitoring stopped"
        break
      case "restored_paused":
      case "settlement_disputed":
        state.gap = state.paused = true
        hold = row.kind === "restored_paused" ? "Restored on hold" : "Settlement disputed"
        break
      case "observation_capacity":
        state.capacityReached = state.paused = true
        hold = "Observation capacity reached"
        break
      case "skipped":
        if (row.evidence.intent_limit) {
          state.intentLimit = state.paused = true
          hold = "Entry limit reached"
        }
        break
      case "resume":
        state.paused = state.gap = false
        hold = undefined
        break
    }
    window?.record(row, hold)
  }
  return { state, record, finish: () => window?.finish() }
}

function dailyWindow(report: IndependentPeriodSchema) {
  const { period: p, config } = report
  const stop = p.end_exclusive_ms,
    start = p.start_ms
  const cutoff = p.journal_through_seq
  const points = p.equity.boundaries
  if (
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
  const covered = Array<{ equity: bigint; allocation: bigint } | undefined>(15)
  const observed = Array<number>(14).fill(0)
  const postings = Array.from(
    { length: 14 },
    () => [] as { seq: number; at: number; id: string; fee: string; gross: string; fills: number }[]
  )
  let prior = config.start_ms
  let blockedFrom = Infinity
  let through = 0
  const reasons = Array<string | undefined>(14)
  function record(row: JournalRow, hold?: string) {
    through = row.seq
    const t = row.occurred_ms
    if (row.kind === "matched" && t >= start && t < stop) {
      const e = row.evidence
      postings[Math.floor((t - start) / day)].push({
        seq: row.seq,
        at: t,
        id: e.intent_id,
        fee: e.fee_usd,
        gross: e.gross_usd,
        fills: e.result.fills.length,
      })
    }
    if (row.kind === "public_continuity") {
      const { status, previous_ms } = row.evidence
      if (status === "interrupted" || status === "recovered") {
        // Opportunities since the last complete read are suppressed through recovery.
        // Mark only those dates. A separate pause or gap still requires Resume.
        for (
          let i = Math.max(0, Math.floor((previous_ms - start) / day));
          i < 14 && start + i * day < t;
          i++
        )
          reasons[i] ??= "Public read interrupted"
      } else if (status === "gap") hold ??= "Observation gap"
    }
    if (hold) {
      // A held poll ending at midnight describes the preceding interval only.
      // Do not mark the next date when a resume shares that boundary.
      if (t < blockedFrom && t >= start && t < stop) reasons[Math.floor((t - start) / day)] = hold
      blockedFrom = Math.min(t, blockedFrom)
    }
    if (row.kind === "resume") {
      prior = Math.max(prior, t, row.evidence.floor_ms)
      blockedFrom = Infinity
    } else if (row.kind === "public_poll") {
      if (
        t < prior ||
        row.evidence.clipped ||
        row.evidence.floor_ms > prior ||
        t - prior > config.latency_limit_ms
      )
        blockedFrom = Math.min(prior, t, blockedFrom)
      if (t > start && prior < stop) {
        for (
          let i = Math.max(0, Math.floor((prior - start) / day));
          i < 14 && start + i * day < t;
          i++
        ) {
          const left = start + i * day
          if (blockedFrom < Math.min(t, left + day)) reasons[i] ??= hold ?? "Observation gap"
          else observed[i] += Math.min(t, left + day) - Math.max(left, prior)
        }
      }
      prior = Math.max(prior, t)
    }
  }
  return { record, finish }
  function finish() {
    if (through !== cutoff) return
    let index = 0
    for (let i = 0; i < 15; i++) {
      const at = start + i * day
      while (index + 1 < points.length && points[index + 1].at_ms <= at) index++
      const point = points[index]
      if (point.status === "verified flat" && point.equity_usd !== null)
        covered[i] = { equity: exact(point.equity_usd), allocation: exact(point.allocation_usd) }
    }
    return observed.map((duration, i) => {
      const a = covered[i],
        b = covered[i + 1]
      const date = new Date(start + i * day).toISOString().slice(0, 10)
      if (reasons[i]) return { date, gap: reasons[i], postings: postings[i] }
      if (a === undefined || b === undefined)
        return { date, gap: "Valuation unavailable", postings: postings[i] }
      if (duration !== day) return { date, gap: "Observation gap", postings: postings[i] }
      const flow = b.allocation - a.allocation
      return {
        date,
        net: b.equity - a.equity - flow,
        start: a.equity,
        end: b.equity,
        flow,
        postings: postings[i],
      }
    })
  }
}

type Days = NonNullable<ReturnType<ReturnType<typeof entryHistory>["finish"]>>

export function closedResult(
  report: IndependentPeriodSchema,
  ledger: RunExportResponse,
  days: Days
) {
  const p = report.period
  if (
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
  const opening = days[0].start!
  const rate = days.every((d) => d.flow === 0n) ? ratio(net * 100n, opening, 2) : undefined
  return { net, fees, gross: net + fees, rate, days, markets: marketEvidence(report, ledger, net) }
}

// Only consume the already verified export prefix of the flat-to-flat interval.
// Group the first leader buy before looking at which entries the follower filled.
type Position = { condition: string; at: number; order: number; net: bigint; filled: boolean }
function summarize(entries: Position[]) {
  let positive = 0n,
    negative = 0n,
    wins = 0,
    losses = 0,
    flats = 0,
    missed = 0
  for (const m of entries) {
    if (!m.filled) {
      missed++
      continue
    }
    if (m.net > 0n) {
      wins++
      positive += m.net
    } else if (m.net < 0n) {
      losses++
      negative -= m.net
    } else flats++
  }
  return { entries, positive, negative, net: positive - negative, wins, losses, flats, missed }
}
function marketEvidence(report: IndependentPeriodSchema, ledger: RunExportResponse, net: bigint) {
  const p = report.period
  if (!p.journal_through_seq || !ledger.observations) return
  const facts = new Map<string, Position>()
  const assets = new Map<string, string>()
  const observations = new Map<string, RunExportResponse["observations"][number]["event"]>()
  for (const { event } of ledger.observations) {
    if (observations.has(event.id)) return
    observations.set(event.id, event)
  }
  const orders = new Map<string, { key: string; buy: boolean }>()
  let fees = 0n,
    filled = 0,
    unfilled = 0
  for (const row of ledger.journal) {
    if (row.seq > p.journal_through_seq) break
    if (row.occurred_ms < p.start_ms || row.occurred_ms >= p.end_exclusive_ms) continue
    if (row.kind === "observed") {
      const event = observations.get(row.evidence.source_id)
      if (
        !event ||
        event.leader !== report.config.leader ||
        event.asset !== row.evidence.asset ||
        event.side !== row.evidence.action ||
        event.received_ms !== row.occurred_ms
      )
        return
      if (event.side === "UNSUPPORTED") return
      if (event.side !== "BUY") continue
      const key = event.condition?.toLowerCase()
      if (
        !key ||
        !/^0x[0-9a-f]{64}$/.test(key) ||
        event.unsupported ||
        event.source_ms < p.start_ms ||
        event.source_ms > row.occurred_ms ||
        (assets.has(event.asset) && assets.get(event.asset) !== key)
      )
        return
      assets.set(event.asset, key)
      const old = facts.get(key)
      if (!old)
        facts.set(key, {
          condition: key,
          at: event.source_ms,
          order: row.seq,
          net: 0n,
          filled: false,
        })
      else if (event.source_ms < old.at) {
        old.at = event.source_ms
        old.order = row.seq
      }
    } else if (row.kind === "approved") {
      const intent = row.evidence,
        key = assets.get(intent.asset)
      const event = observations.get(intent.source_id)
      if (
        !key ||
        !event ||
        event.side !== intent.side ||
        event.asset !== intent.asset ||
        (intent.condition && intent.condition.toLowerCase() !== key) ||
        orders.has(intent.id)
      )
        return
      orders.set(intent.id, { key, buy: intent.side === "BUY" })
    } else if (row.kind === "matched") {
      const order = orders.get(row.evidence.intent_id)
      if (!order) return
      orders.delete(row.evidence.intent_id)
      const gross = exact(row.evidence.gross_usd),
        fee = exact(row.evidence.fee_usd)
      if (!row.evidence.result.fills.length) {
        if (gross || fee) return
        unfilled++
        continue
      }
      const entry = facts.get(order.key)!
      if (!order.buy && !entry.filled) return
      entry.filled = true
      entry.net += (order.buy ? -gross : gross) - fee
      fees += fee
      filled++
    } else if (row.kind === "modeled_capital_return") {
      const key = assets.get(row.evidence.asset)
      if (!key || !facts.get(key)?.filled) return
      facts.get(key)!.net += exact(row.evidence.amount)
    }
  }
  const list = Array.from(facts.values()).sort(
    (a, b) => b.at - a.at || a.order - b.order || a.condition.localeCompare(b.condition)
  )
  const full = summarize(list)
  if (
    !list.length ||
    full.net !== net ||
    filled !== p.decision_summary.filled_orders ||
    unfilled !== p.decision_summary.unfilled_orders ||
    fees !== exact(p.activity?.fees_usd)
  )
    return
  return { full, recent: summarize(list.slice(0, 20)) }
}
export type Outcomes = NonNullable<ReturnType<typeof marketEvidence>>["full"]
export function ratio(numerator: bigint, denominator: bigint, places: number) {
  if (denominator <= 0n) return
  const magnitude = numerator < 0n ? -numerator : numerator
  const scale = 10n ** BigInt(places)
  const rounded = (magnitude * scale + denominator / 2n) / denominator
  return (
    (numerator < 0n && rounded > 0n ? "-" : "") +
    String(rounded / scale) +
    "." +
    String(rounded % scale).padStart(places, "0")
  )
}
