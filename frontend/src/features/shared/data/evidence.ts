import type {
  JointReportResponse as Account,
  JointPeriodResponse as Period,
  Posting,
  Pending,
  StartReview,
  SourceEvent,
} from "@/generated/api/types.gen"
import {
  postedFlows,
  consistentCash,
  consistentSpendable,
  consistentFlows,
  flowFields,
  utcBounds,
} from "@/domain/interval"
import { matchedAmounts } from "@/domain/run"
import { validFee } from "@/domain/decision"
import { needsSuppliedReplay } from "@/domain/strategy"
import { exact, scaled, unit } from "@/domain/amounts"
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
    if (!lot) continue
    const remaining = exact(lot.shares)
    if (!remaining) continue
    if (!members.delete(id)) return false
    const amount = scaled(row.held_by_member[id])
    const basis = scaled(lot.cost_basis_usd)
    const acquired = exact(lot.acquired_shares)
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
  run?: Account,
  first?: [number, string] | null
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
  const next = !pending && state && queue ? queue[state.cursor] : first
  if (
    next &&
    (!observations[next[0]] ||
      (next[1] && members[next[1]]?.leader !== observations[next[0]].leader))
  )
    return false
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
      if (row.proposed_member !== expected || row.asset !== proposed?.asset) return false
      proposal = true
    } else if (scaled(row.proposed_usd) !== 0n) return false
  }
  return !required.size && !!expected === proposal
}

function allocations(members: StartReview["members"], cash: string) {
  const values = Object.values(members)
  if (values.every((m) => m.weight === undefined && m.allocation_usd === undefined)) return true
  if (values.length !== 2 || new Set(values.map((m) => m.leader)).size !== 2) return false
  const pool = exact(cash)
  let sum = 0n
  for (const m of values) {
    if (!m.weight || !m.allocation_usd) return false
    const weight = exact(m.weight)
    const allocation = exact(m.allocation_usd)
    if (
      !weight ||
      !allocation ||
      allocation > exact(m.budget_usd) ||
      allocation !== ((pool * weight) / unit / unit) * (unit / 100n)
    )
      return false
    sum += weight
  }
  return sum === 100n * unit
}

export function verifiedStart(review: StartReview) {
  if (!allocations(review.members, review.cash)) return false
  if (
    review.replay?.source !== "supplied" &&
    Object.values(review.members).some(needsSuppliedReplay)
  )
    return false
  // Existing accounts have a separate current ledger. Inspect it before showing exposure.
  if (review.existing) return true
  const events = review.replay?.events ?? []
  const first = review.replay?.first_claim
  if (!!events.length !== !!first || (first && events[first[0]]?.side === "BUY" && !first[1]))
    return false
  return verifiedRows(review.exposure, review.members, events, undefined, first)
}

function approved(approval: Reservation | undefined | null, row: Pending) {
  return (
    !!approval &&
    row.order.id === approval.intent_id &&
    row.source_id === approval.source_id &&
    row.received_ms === approval.received_ms &&
    row.member === approval.member &&
    row.order.asset === approval.asset &&
    row.order.side === approval.side &&
    row.order.size === approval.size &&
    row.reserve_usd === approval.reserve_usd
  )
}

function verifiedPermissions(state: Account["state"]) {
  if (!("supervised" in state)) return true
  const last = state.controls.findLast((c) => !("member" in c))
  if (state.supervised && (state.restore_hold || last?.action !== "supervise")) return false
  // Restore fences observation without appending a user control.
  if (
    !state.supervised &&
    last?.action === "supervise" &&
    !state.restore_hold &&
    state.last_released_cursor === undefined
  )
    return false
  return Object.entries(state.members).every(([key, member]) => {
    if (member.paused) return true
    const action = state.controls.findLast((c) => !("member" in c) || c.member === key)
    return state.supervised && action?.action === "resume"
  })
}

type PeriodAsset = import("@/generated/api/types.gen").PeriodAsset
type Reconciled = Extract<Period["period"], { status: "reconciled" }>
type Position = {
  entered: number
  acquired: bigint
  units: bigint
  cost: bigint
  fees: bigint
  receivable: bigint
  returned: bigint
  settlement: PeriodAsset["settlement"]
  protection?: import("@/generated/api/types.gen").Protection
  settled?: bigint
}
type Member = ReturnType<typeof postedFlows> & { assets: Map<string, Position> }

// A Replay observation may carry a book that arrived before the observation itself.
// Use the latest causal source and preserve the first receipt on redelivery.
function replayBid(run: Account, asset: string, at: number) {
  if (!("events" in run.request)) return
  const books = run.request.events.flatMap((event) => {
    const book = event.book
    return event.asset === asset &&
      book &&
      book.source_ms <= book.received_ms &&
      book.received_ms <= at
      ? [book]
      : []
  })
  return books.sort((a, b) => b.source_ms - a.source_ms || a.received_ms - b.received_ms)[0]?.bid
}

function postedByMember(run: Account, interval?: { period: Reconciled; start: number }) {
  if (
    (!("events" in run.request) || "recorded" in run.request) &&
    Object.values(run.config.members).some(needsSuppliedReplay)
  )
    return
  const members = new Map<string, Member>(
    Object.keys(run.config.members).map((key) => [key, { ...postedFlows(), assets: new Map() }])
  )
  const total = postedFlows()
  const initial = exact(run.request.starting_cash_usd)
  const cash = () => total.cash(initial)
  const seen = new Set<string>()
  let pending: Reservation | undefined
  let disputed = false
  // Inspect the same validated postings before each UTC boundary. An older export
  // stops at its own sequence even if a later disposition has since arrived.
  const boundaries = interval
    ? [
        { at: interval.start, balance: interval.period.opening },
        { at: interval.period.end_exclusive_ms, balance: interval.period.closing },
      ]
    : []
  function checkThrough(index: number, time: number) {
    while (
      boundaries.length &&
      (index === interval?.period.journal_through_seq || time >= boundaries[0].at)
    ) {
      const { at, balance } = boundaries.shift()!
      if (!consistentBoundary(run, balance, at, members, pending, disputed)) return false
    }
    return true
  }
  const sourceFor = observationLinks(run)
  let previous = run.request.start_ms
  for (const [index, row] of run.state.journal.entries()) {
    if (row.booked_ms < previous || !checkThrough(index, row.booked_ms)) return
    previous = row.booked_ms
    if ("protection" in row && row.protection) {
      const source = sourceFor(row)
      const position = source && row.member && members.get(row.member)?.assets.get(source.asset)
      const trigger = row.protection
      if (!position || !source || !position.units) return
      if (position.protection) {
        if (!identical(position.protection, trigger)) return
      } else {
        if (
          trigger.source_id !== source.id ||
          trigger.triggered_ms !== row.booked_ms ||
          replayBid(run, source.asset, row.booked_ms) !== trigger.bid ||
          exact(trigger.shares) !== position.units ||
          !["SELL", "TICK"].includes(source.side)
        )
          return
        position.protection = trigger
      }
    }
    if (row.financial_effect === "reserve") {
      if (pending || seen.has(row.intent_id) || !members.has(row.member)) return
      seen.add(row.intent_id)
      pending = row
    }
    if ("order" in row) {
      if (!approved(pending, row) || exact(row.cash_before_usd) !== cash()) return
      pending = undefined
    }
    if (row.financial_effect === "resolve") {
      const event =
        "events" in run.request
          ? run.request.events[row.event_index]
          : "observations" in run.state
            ? run.state.observations[row.event_index]
            : undefined
      if (
        event?.side !== "RESOLVE" ||
        event.id !== row.source_id ||
        event.received_ms !== row.received_ms
      )
        return
      const payout = exact(event.payout)
      if (payout !== exact(run.state.terminal[event.asset]?.payout)) return
      for (const member of members.values()) {
        const position = member.assets.get(event.asset)
        if (!position) continue
        const value = position.units * payout
        if (position.settlement !== "unresolved" || value % unit) return
        position.settled = position.units
        position.units = 0n
        position.receivable = value / unit
        position.settlement = "awaiting_return"
      }
    }
    if (row.financial_effect === "dispute") {
      disputed = true
      let restricted = 0n
      for (const member of members.values()) {
        const position = member.assets.get(row.asset)
        if (!position) continue
        position.settlement = "disputed"
        restricted += position.returned
      }
      if (restricted !== exact(row.restricted_return_usd)) return
    }
    if (row.financial_effect !== "match" && row.financial_effect !== "return") continue
    const part = members.get(row.member)
    if (!part) return
    if (row.financial_effect === "match") {
      const match = matchedAmounts(row.order, row)
      if (!match) return
      const { filled, requested, limit, fee } = match
      const { asset, side } = row.order
      const lot = run.state.members[row.member]?.lots[asset]
      if (!lot) return
      const depth = "ask_before" in row ? exact(row.ask_before) : exact(row.bid_before)
      const remaining = "ask_after" in row ? exact(row.ask_after) : exact(row.bid_after)
      if (depth !== remaining + filled) return
      if (side === "BUY") {
        const gross = (limit * requested) / unit
        const debit = match.gross + fee
        const reserved = exact(row.reserve_usd)
        const prior = part.assets.get(asset)
        if (
          (prior &&
            (!run.config.members[row.member]?.rules?.repeat ||
              prior.settlement !== "unresolved")) ||
          !validFee(gross, reserved - gross) ||
          debit > reserved
        )
          return
        const active = prior?.units ? prior : undefined
        part.assets.set(asset, {
          entered: active && !filled ? active.entered : row.booked_ms,
          acquired: (active?.acquired ?? 0n) + filled,
          units: (prior?.units ?? 0n) + filled,
          cost: (active?.cost ?? 0n) + debit,
          fees: (prior?.fees ?? 0n) + fee,
          receivable: 0n,
          returned: 0n,
          settlement: "unresolved",
        })
      } else {
        const position = part.assets.get(asset)
        if (
          !position ||
          position.settlement !== "unresolved" ||
          position.units < requested ||
          (position.units !== requested && !run.config.members[row.member]?.rules?.fraction_sold)
        )
          return
        position.units -= filled
        position.fees += fee
      }
      total.match(side, match)
      part.match(side, match)
      if (cash() !== exact(row.cash_after_usd)) return
    } else {
      const position = part.assets.get(row.asset)
      if (
        !position ||
        position.settlement !== "awaiting_return" ||
        position.receivable !== exact(row.returned_usd)
      )
        return
      position.returned = position.receivable
      position.receivable = 0n
      position.settlement = "returned"
      total.returned(position.returned)
      part.returned(position.returned)
    }
  }
  if (!checkThrough(run.state.journal.length, Infinity)) return
  if (run.state.pending ? !approved(pending, run.state.pending) : !!pending) return
  for (const [member, record] of Object.entries(run.state.members)) {
    const positions = members.get(member)?.assets
    if (!positions || positions.size !== Object.keys(record.lots).length) return
    for (const [asset, lot] of Object.entries(record.lots)) {
      const position = positions.get(asset)
      if (
        !position ||
        !identical(position.protection ?? null, lot.protection ?? null) ||
        position.entered !== lot.entered_ms ||
        position.units !== exact(lot.shares) ||
        position.acquired !== exact(lot.acquired_shares) ||
        position.cost !== exact(lot.cost_basis_usd)
      )
        return
      if (Object.hasOwn(run.state.terminal, asset)) {
        if (
          exact(lot.shares) ||
          lot.settlement_shares === undefined ||
          exact(lot.settlement_shares) !== position.settled ||
          lot.payout !== run.state.terminal[asset].payout
        )
          return
      } else if (lot.settlement_shares !== undefined || position.settled !== undefined) return
    }
  }
  if (total.sums.fees_usd !== exact(run.state.fees_usd) || cash() !== exact(run.state.cash_usd))
    return
  return members
}

export function verifiedExposure(run: Account) {
  const { request, state, exposure } = run
  const replay = "events" in request
  const source = replay ? ("recorded" in request ? "recorded" : "supplied") : "public"
  const postings = postedByMember(run)
  const reserved = exact(run.reserved_usd)
  const disputed = "disputes" in state && Object.keys(state.disputes ?? {}).length > 0
  return (
    !!postings &&
    allocations(run.config.members, request.starting_cash_usd) &&
    verifiedPermissions(state) &&
    Object.entries(run.config.members).every(([key, terms]) => {
      const member = state.members[key]
      const posted = postings.get(key)!
      return (
        member &&
        terms.weight === ("weights" in request ? request.weights?.[key] : undefined) &&
        posted.sums.fees_usd === exact(member.fees_usd) &&
        posted.cash(exact(terms.allocation_usd ?? terms.budget_usd)) === exact(member.available_usd)
      )
    }) &&
    source === exposure.source &&
    replay === "schedule" in run.config &&
    replay === !("observations" in state) &&
    reserved === exact(state.pending?.reserve_usd ?? "0") &&
    consistentSpendable(state.cash_usd, run.reserved_usd, run.shared_spendable_usd, disputed) &&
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
          (row.side !== event.side &&
            !(event.side === "TICK" && row.side === "SELL" && row.protection)) ||
          approvals.get(row.intent_id) !== row))
    )
      return
    return event
  }
  return (row: Posting) => {
    if (!("order" in row)) return indexed(row)
    const approval = approvals.get(row.order.id)
    if (!approval || !approved(approval, row)) return
    const event = indexed(approval)
    if ("source_ms" in row && row.source_ms !== event?.source_ms) return
    return event
  }
}

function consistentAssets(
  assets: Record<string, PeriodAsset>,
  positions: Map<string, Position>,
  receivable: string
) {
  if (positions.size !== Object.keys(assets).length) return false
  let due = 0n
  for (const [asset, position] of positions) {
    const row = assets[asset]
    if (
      !row ||
      row.settlement !== position.settlement ||
      exact(row.open_units) !== position.units ||
      exact(row.purchase_cost_usd) !== position.cost ||
      exact(row.fees_usd) !== position.fees ||
      exact(row.receivable_usd) !== position.receivable ||
      exact(row.returned_usd) !== position.returned
    )
      return false
    due += position.receivable
  }
  return due === exact(receivable)
}

function consistentBoundary(
  run: Account,
  balance: Reconciled["opening"],
  boundary: number,
  posted: Map<string, Member>,
  pending: Reservation | undefined,
  held: boolean
) {
  const active = run.request.start_ms < boundary
  const entries = Object.values(balance.members)
  if (
    !consistentSpendable(balance.cash_usd, balance.reserved_usd, balance.spendable_usd, held) ||
    entries.length !== posted.size ||
    !consistentCash(balance, balance.cash_usd, active ? run.request.starting_cash_usd : "0") ||
    entries.reduce((sum, member) => sum + member.pending_intents, 0) !== balance.pending_intents ||
    !([...flowFields, "reserved_usd", "receivable_usd"] as const).every(
      (key) => entries.reduce((sum, member) => sum + exact(member[key]), 0n) === exact(balance[key])
    )
  )
    return false
  for (const [key, evidence] of posted) {
    const member = balance.members[key]
    if (
      !member ||
      !consistentAssets(member.assets, evidence.assets, member.receivable_usd) ||
      !flowFields.every((field) => exact(member[field]) === evidence.sums[field]) ||
      !consistentCash(
        member,
        member.available_usd,
        active
          ? (run.config.members[key].allocation_usd ?? run.config.members[key].budget_usd)
          : "0"
      )
    )
      return false
    const orders = Object.values(member.commitments)
    if (pending?.member === key) {
      const claim = member.commitments[pending.intent_id]
      if (
        !claim ||
        orders.length !== 1 ||
        claim.side !== pending.side ||
        claim.asset !== pending.asset ||
        exact(claim.requested_units) !== exact(pending.size) ||
        exact(claim.reserved_usd) !== exact(pending.reserve_usd)
      )
        return false
    } else if (orders.length) return false
    if (
      orders.length !== member.pending_intents ||
      orders.reduce((sum, order) => sum + exact(order.reserved_usd), 0n) !==
        exact(member.reserved_usd)
    )
      return false
  }
  return true
}

function consistentPeriod(run: Account, period: Reconciled, start: number) {
  const { opening, closing, activity } = period
  const members = Object.keys(run.config.members)
  if (
    !consistentFlows(opening, closing, activity) ||
    Object.keys(activity.members).length !== members.length ||
    !postedByMember(run, { period, start })
  )
    return false
  return members.every((key) => {
    const part = activity.members[key]
    return !!part && consistentFlows(opening.members[key], closing.members[key], part)
  })
}

export function alignedPeriod(run: Account, data: Period) {
  const { start, end } = utcBounds(data.period)
  const p = data.period
  const { config } = run
  const members = Object.entries(config.members)
  const policy: Period["policy"] = {
    sale_notices_allowed: config.mode === "joint_shadow_replay" && config.sale_notices_allowed,
    engine: config.engine,
    evidence_model: config.evidence_model,
    fee_model: config.fee_model,
    settlement_model: config.settlement_model,
    snapshot_sha256: config.snapshot_sha256,
  }
  if (
    end !== p.end_exclusive_ms ||
    p.journal_through_seq > run.state.journal.length ||
    (data.version === run.version && p.journal_through_seq !== run.state.journal.length) ||
    data.mode !== config.mode ||
    !identical(data.policy, policy) ||
    data.shared_account_id !== run.shared_account_id ||
    Object.keys(data.member_names).length !== members.length ||
    Object.keys(data.revisions).length !== members.length ||
    !members.every(
      ([id, m]) => data.revisions[id] === m.revision && data.member_names[id] === m.name
    )
  )
    return false
  if (p.status !== "reconciled") return true
  if (!consistentPeriod(run, p, start)) return false
  const expected = run.state.journal
    .slice(0, p.journal_through_seq)
    .flatMap((row, i) => (row.booked_ms >= start && row.booked_ms < end ? [i + 1] : []))
  if (expected.length !== p.decisions.length) return false
  const link = observationLinks(run)
  return p.decisions.every((d, i) => {
    const sequence = expected[i]
    const row = run.state.journal[sequence - 1]
    const event = link(row)
    if ("source_id" in row && !event) return false
    const order = "order" in row ? row.order : undefined
    // Compare the entire exported decision with its authoritative posting, including
    // the displayed identity of non-order events such as returns and disputes.
    return identical(d, {
      sequence,
      evidence: row,
      occurred_ms: row.booked_ms,
      kind: row.kind,
      member: row.member,
      asset: "asset" in row ? row.asset : (order?.asset ?? event?.asset ?? null),
      intent_id: "intent_id" in row ? row.intent_id : (order?.id ?? null),
      source_id: "source_id" in row ? row.source_id : null,
      observation: order ? null : (event ?? null),
    })
  })
}
