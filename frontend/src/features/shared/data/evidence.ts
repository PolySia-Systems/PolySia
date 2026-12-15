import type {
  JointReportResponse as Account,
  JointPeriodResponse as Period,
  Posting,
  StartReview,
  SourceEvent,
} from "@/generated/api/types.gen"
import { utcBounds } from "@/domain/interval"
import { exact, scaled } from "@/domain/strategy"
import { identical } from "@/platform/transport/values"

type Risk = Account["exposure"]
type Outcome = Risk["unlinked"][number]
type Group = Risk["events"][number]

function balanced(group: Group) {
  return (["held_usd", "reserved_usd", "proposed_usd"] as const).every(
    (field) =>
      scaled(group[field]) === group.outcomes.reduce((sum, row) => sum + scaled(row[field]), 0n)
  )
}

function held(row: Outcome, state?: Account["state"]) {
  const members = new Set(Object.keys(row.held_by_member))
  let total = 0n
  for (const [id, member] of Object.entries(state?.members ?? {})) {
    const lot = member.lots[row.asset]
    if (!lot || exact(lot.shares) === 0n) continue
    if (!members.delete(id)) return false
    const amount = scaled(row.held_by_member[id])
    const basis = scaled(lot.cost_basis_usd)
    const acquired = exact(lot.acquired_shares),
      remaining = exact(lot.shares)
    if (remaining > acquired || amount <= 0n || amount > basis) return false
    // Verify the published proportion by cross multiplication. Python Decimal retains
    // 28 significant digits, including for a non-terminating partial position.
    const delta = (amount * acquired - basis * remaining) * 2n
    const step = 10n ** BigInt(Math.max(0, amount.toString().length - 28))
    const error = delta < 0n ? -delta : delta
    if (
      amount % step ||
      error > step * acquired ||
      (error === step * acquired && (amount / step) % 2n)
    )
      return false
    total += amount
  }
  return !members.size && total === scaled(row.held_usd)
}

function verifiedRows(
  risk: Risk,
  members: StartReview["members"],
  observations: SourceEvent[],
  run?: Account
) {
  const state = run?.state
  const pending = state?.pending
  const invalid = new Set(
    state && "invalid_observations" in state ? state.invalid_observations : []
  )
  if (invalid.size !== risk.excluded || [...invalid].some((i) => !observations[i])) return false
  const leaders = new Set(Object.values(members).map((m) => m.leader))
  const required = new Set<string>()
  const mapped = new Map<string, string | null>()
  const conditions = new Map<string, string | null>()
  const scopes = new Map<string, string | null>()
  const tokens = new Map<string, string | null>()
  function bind(index: Map<string, string | null>, key: string, value: string) {
    index.set(key, !index.has(key) || index.get(key) === value ? value : null)
  }
  function scope(
    asset: string,
    item: { condition?: string | null; outcome_index?: number | null }
  ) {
    const condition = item.condition?.toLowerCase()
    const index = item.outcome_index
    if (!condition || !/^0x[0-9a-f]{64}$/.test(condition) || (index !== 0 && index !== 1)) return
    const key = condition + ":" + index
    bind(scopes, asset, key)
    bind(tokens, key, asset)
    return condition
  }
  for (const [index, event] of observations.entries()) {
    if (event.side !== "BUY" && event.side !== "SELL") continue
    if (invalid.has(index) || !leaders.has(event.leader)) {
      mapped.set(event.asset, null)
      continue
    }
    required.add(event.asset)
    const condition = scope(event.asset, event)
    if (condition && "event_id" in event && event.event_id) {
      bind(mapped, event.asset, event.event_id)
      bind(conditions, condition, event.event_id)
    }
  }
  for (const member of Object.values(state?.members ?? {})) {
    for (const [asset, lot] of Object.entries(member.lots)) {
      if (!exact(lot.shares)) continue
      required.add(asset)
      scope(asset, lot)
    }
  }
  if (pending) {
    required.add(pending.order.asset)
    if ("condition" in pending) scope(pending.order.asset, pending)
    if (
      !members[pending.member] ||
      (pending.order.side === "SELL" &&
        (exact(pending.reserve_usd) !== 0n ||
          !state ||
          exact(pending.order.size) >
            exact(state.members[pending.member]?.lots[pending.order.asset]?.shares ?? "0")))
    )
      return false
  }
  function parent(asset: string) {
    const key = scopes.get(asset)
    const event = mapped.get(asset)
    return key && event && tokens.get(key) === asset && conditions.get(key.split(":")[0]) === event
      ? event
      : undefined
  }
  const parents = new Set<string>()
  for (const group of risk.events) {
    if (
      parents.has(group.event_id) ||
      !group.outcomes.length ||
      !balanced(group) ||
      group.outcomes.some(({ asset }) => parent(asset) !== group.event_id)
    )
      return false
    parents.add(group.event_id)
  }
  if (risk.unlinked.some(({ asset }) => parent(asset))) return false
  const queue =
    run &&
    ("schedule" in run.config
      ? run.config.schedule
      : "queue" in run.state
        ? run.state.queue
        : undefined)
  const next = !pending && state && queue ? queue[state.cursor] : undefined
  const proposed = next && !invalid.has(next[0]) ? observations[next[0]] : undefined
  const expected =
    proposed?.side === "BUY" && next && members[next[1]]?.leader === proposed.leader
      ? next[1]
      : null
  let proposal = false
  for (const row of [...risk.unlinked, ...risk.events.flatMap((group) => group.outcomes)]) {
    if (!required.delete(row.asset) || !held(row, state)) return false
    const order = pending?.order.asset === row.asset ? pending : undefined
    if (
      scaled(row.reserved_usd) !== scaled(order?.reserve_usd ?? "0") ||
      scaled(row.sale_shares) !== scaled(order?.order.side === "SELL" ? order.order.size : "0")
    )
      return false
    if (row.proposed_member !== null) {
      const member = members[row.proposed_member]
      if (proposal || pending || !member || scaled(member.entry_usd) !== scaled(row.proposed_usd))
        return false
      if (
        run
          ? row.proposed_member !== expected || row.asset !== proposed?.asset
          : !observations.some(
              (e) => e.side === "BUY" && e.asset === row.asset && e.leader === member.leader
            )
      )
        return false
      proposal = true
    } else if (scaled(row.proposed_usd) !== 0n) return false
  }
  return !required.size && (!run || !!expected === proposal)
}

export function verifiedStart(review: StartReview) {
  // Existing accounts have a separate current ledger. Inspect it before showing exposure.
  return (
    review.existing || verifiedRows(review.exposure, review.members, review.replay?.events ?? [])
  )
}

export function verifiedExposure(run: Account) {
  const { request, state, exposure } = run
  const replay = "events" in request
  const source = replay ? ("recorded" in request ? "recorded" : "supplied") : "public"
  const reserved = exact(run.reserved_usd)
  const disputed = "disputes" in state && Object.keys(state.disputes ?? {}).length > 0
  return (
    source === exposure.source &&
    replay === "schedule" in run.config &&
    replay === !("observations" in state) &&
    reserved === exact(state.pending?.reserve_usd ?? "0") &&
    exact(run.shared_spendable_usd) === (disputed ? 0n : exact(state.cash_usd) - reserved) &&
    verifiedRows(
      exposure,
      run.config.members,
      replay ? request.events : "observations" in state ? state.observations : [],
      run
    )
  )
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
