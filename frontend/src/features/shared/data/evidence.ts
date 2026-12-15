import type {
  JointReportResponse as Account,
  JointPeriodResponse as Period,
  Posting,
} from "@/generated/api/types.gen"
import { utcBounds } from "@/domain/interval"
import { exact } from "@/domain/strategy"
import { identical } from "@/platform/transport/values"

export function verifiedExposure(run: Account) {
  const { request, state, exposure } = run
  const source = "events" in request ? ("recorded" in request ? "recorded" : "supplied") : "public"
  const pending = state.pending
  const reserved = exact(run.reserved_usd)
  const disputed = "disputes" in state && Object.keys(state.disputes ?? {}).length > 0
  if (
    source !== exposure.source ||
    reserved !== exact(pending?.reserve_usd ?? "0") ||
    exact(run.shared_spendable_usd) !== (disputed ? 0n : exact(state.cash_usd) - reserved)
  )
    return false
  const observations =
    "events" in request ? request.events : "observations" in state ? state.observations : []
  const mapped = new Set(
    observations.flatMap((e) => ("event_id" in e && e.event_id ? [e.event_id + ":" + e.asset] : []))
  )
  const assets = new Set<string>()
  const parents = new Set<string>()
  for (const group of exposure.events) {
    if (
      parents.has(group.event_id) ||
      group.outcomes.some((row) => !mapped.has(group.event_id + ":" + row.asset))
    )
      return false
    parents.add(group.event_id)
  }
  for (const row of [...exposure.unlinked, ...exposure.events.flatMap((group) => group.outcomes)]) {
    if (assets.has(row.asset)) return false
    assets.add(row.asset)
    if (exact(row.reserved_usd) !== (row.asset === pending?.order.asset ? reserved : 0n))
      return false
    if (
      row.proposed_member &&
      (pending || run.config.members[row.proposed_member]?.entry_usd !== row.proposed_usd)
    )
      return false
  }
  return !pending || assets.has(pending.order.asset)
}

type Reservation = Extract<Posting, { financial_effect: "reserve" }>
export function observationLinks(run: Account) {
  const events =
    "events" in run.request
      ? run.request.events
      : "observations" in run.state
        ? run.state.observations
        : []
  const invalid = new Set("invalid_observations" in run.state ? run.state.invalid_observations : [])
  const scoped = new Map<string, number>()
  for (const [index, event] of events.entries()) {
    const key = event.leader + ":" + event.id
    const earlier = scoped.get(key)
    if (earlier !== undefined) {
      invalid.add(earlier)
      invalid.add(index)
    } else scoped.set(key, index)
  }
  const approvals = new Map<string, Reservation | null>()
  for (const row of run.state.journal) {
    if (row.financial_effect === "reserve")
      approvals.set(row.intent_id, approvals.has(row.intent_id) ? null : row)
  }
  function indexed(row: Posting) {
    if (!("event_index" in row)) return
    const event = events[row.event_index]
    if (
      !event ||
      !Number.isSafeInteger(row.event_index) ||
      invalid.has(row.event_index) ||
      event.id !== row.source_id ||
      event.received_ms !== row.received_ms ||
      (row.member !== null && run.config.members[row.member]?.leader !== event.leader) ||
      (row.financial_effect === "resolve" && event.side !== "RESOLVE") ||
      (row.financial_effect === "reserve" &&
        (row.asset !== event.asset ||
          row.side !== event.side ||
          approvals.get(row.intent_id) !== row))
    )
      return
    return event
  }
  return (row: Posting) => {
    if (!("order" in row)) return indexed(row)
    const approval = approvals.get(row.order.id)
    if (
      !approval ||
      row.source_id !== approval.source_id ||
      row.received_ms !== approval.received_ms ||
      row.member !== approval.member ||
      row.order.asset !== approval.asset ||
      row.order.side !== approval.side ||
      row.order.size !== approval.size ||
      row.reserve_usd !== approval.reserve_usd
    )
      return
    const event = indexed(approval)
    if ("source_ms" in row && row.source_ms !== event?.source_ms) return
    return event
  }
}

export function alignedPeriod(run: Account, data: Period) {
  const { start, end } = utcBounds(data.period)
  const p = data.period
  if (
    end !== p.end_exclusive_ms ||
    p.journal_through_seq > run.state.journal.length ||
    (data.version === run.version && p.journal_through_seq !== run.state.journal.length) ||
    data.mode !== run.config.mode ||
    data.shared_account_id !== run.shared_account_id ||
    !Object.entries(run.config.members).every(
      ([id, m]) => data.revisions[id] === m.revision && data.member_names[id] === m.name
    )
  )
    return false
  if (data.period.status !== "reconciled") return true
  const expected = run.state.journal
    .slice(0, p.journal_through_seq)
    .flatMap((row, i) => (row.booked_ms >= start && row.booked_ms < end ? [i + 1] : []))
  if (expected.length !== p.decisions.length) return false
  const link = observationLinks(run)
  return p.decisions.every((d, i) => {
    if (d.sequence !== expected[i] || d.occurred_ms !== d.evidence.booked_ms) return false
    const row = run.state.journal[d.sequence - 1]
    if (!row || row.member !== d.member || row.kind !== d.kind || !identical(row, d.evidence))
      return false
    const event = link(row)
    if ("source_id" in row && (row.source_id !== d.source_id || !event)) return false
    if ("order" in row)
      return d.intent_id === row.order.id && d.observation === null && d.asset === event?.asset
    return identical(d.observation, event ?? null)
  })
}
