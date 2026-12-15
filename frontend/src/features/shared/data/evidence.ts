import type {
  JointReportResponse as Account,
  JointPeriodResponse as Period,
  Posting,
} from "@/generated/api/types.gen"
import { identical } from "@/platform/transport/values"

type Reservation = Extract<Posting, { financial_effect: "reserve" }>
export function observationLinks(run: Account) {
  const events =
    "events" in run.request
      ? run.request.events
      : "observations" in run.state
        ? run.state.observations
        : []
  const invalid = new Set("invalid_observations" in run.state ? run.state.invalid_observations : [])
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
  if (
    data.mode !== run.config.mode ||
    data.shared_account_id !== run.shared_account_id ||
    !Object.entries(run.config.members).every(
      ([id, m]) => data.revisions[id] === m.revision && data.member_names[id] === m.name
    )
  )
    return false
  if (data.period.status !== "reconciled") return true
  const link = observationLinks(run)
  return data.period.decisions.every((d) => {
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
