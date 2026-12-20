import { accountActivity, accountCommand, accountProposal } from "@/generated/api/sdk.gen"
import type {
  AccountCommandData,
  Activity,
  Exercise,
  ProposedOrder,
  Subject,
} from "@/generated/api/types.gen"
import { policy, ReadError, UnverifiedScope } from "@/platform/transport/client"
import { identical } from "@/platform/transport/values"
import { instant } from "@/domain/instant"
import { exact, unit } from "@/domain/strategy"
export type { Activity, Exercise, ProposedOrder, Subject }
export type Command = AccountCommandData["body"]

// Tab-local attribution only. Never retain a proposal, a sendable command or an account read.
export function reference(command: Command) {
  const { subject, operation, action } = command
  const match =
    "review" in command
      ? {
          draft: command.draft,
          revision: command.revision,
          opening: command.opening ?? null,
          terms: command.terms_id,
          digest: command.review,
        }
      : "intent" in command
        ? { intent: command.intent }
        : { version: command.control + 1 }
  return { subject, operation, action, match }
}
export type Reference = ReturnType<typeof reference>

export function sameSubject({ subject }: Reference, data: Subject) {
  return (
    subject.wallet === data.wallet &&
    subject.session === data.session &&
    subject.revision === data.revision &&
    subject.lifetime === data.lifetime
  )
}

export function receipt({ operation, action, subject, match }: Reference, data: Activity) {
  if ("version" in match && match.version !== undefined)
    return (
      data.last_control === operation &&
      data.control === match.version &&
      data.paused &&
      data.stopped === (action === "stop")
    )
  if ("intent" in match && match.intent !== undefined)
    return data.orders.some(
      (o) =>
        o.operation === match.intent &&
        (action === "cancel" ? o.cancelled_by : o.last_recheck) === operation
    )
  return data.orders.find(
    (o) =>
      o.operation === operation &&
      o.draft === match.draft &&
      o.revision === match.revision &&
      o.subject.revision === subject.revision &&
      o.opening === match.opening &&
      o.terms_id === match.terms &&
      o.review === match.digest
  )
}

function verify(ok: unknown): asserts ok {
  if (!ok) throw new ReadError("The execution evidence changed. Check this account again.")
}
const reasons = [
  "capital",
  "currency",
  "fees",
  "timing",
  "reference_identity",
  "unverified_result",
  "depth_differs",
  "book_differs",
  "target_differs",
] as const
export type ComparisonCode = (typeof reasons)[number]

function withVerifiedComparison(order: Activity["orders"][number]) {
  const { trace } = order
  const pair = trace.comparison
  if (!pair) return order
  const codes = new Set(pair.difference_codes)
  const dispatch = trace.admitted
  if (
    !trace.reference_missing &&
    codes.size === pair.difference_codes.length &&
    pair.difference_codes.every((code) => reasons.some((known) => known === code)) &&
    codes.has("capital") &&
    codes.has("currency") &&
    codes.has("fees") &&
    Number.isSafeInteger(pair.at_ms) &&
    pair.at_ms >= order.source_ms &&
    pair.at_ms <= 8640000000000000 &&
    exact(pair.matched) <= exact(pair.quantity) &&
    codes.has("reference_identity") === (pair.intent === order.operation) &&
    codes.has("unverified_result") === (order.status !== "closed") &&
    codes.has("timing") ===
      (dispatch?.earliest_ms !== pair.at_ms || dispatch?.latest_ms !== pair.at_ms) &&
    codes.has("target_differs") === (exact(order.quantity) !== exact(pair.quantity)) &&
    codes.has("depth_differs") === (exact(trace.depth) !== exact(pair.depth)) &&
    !(codes.has("depth_differs") && codes.has("book_differs"))
  )
    return order
  return { ...order, trace: { ...trace, comparison: null, reference_missing: true } }
}

function checked(query: Subject, data: Activity) {
  const { wallet, session, revision, lifetime } = data
  if (
    !identical(query, { wallet, session, revision, lifetime }) ||
    data.orders.some(
      ({ subject }) =>
        subject.wallet !== wallet ||
        subject.lifetime !== lifetime ||
        subject.session !== session ||
        subject.revision <= 0 ||
        subject.revision > revision
    )
  )
    throw new UnverifiedScope("Check the original account before using these readings.")
  verify(
    (!data.stopped || data.paused) &&
      (!data.can_increase || (data.can_control && data.can_reconcile)) &&
      (!data.can_cancel || data.can_control) &&
      (!data.can_reduce || data.can_reconcile)
  )
  const ids = new Set<string>()
  const trades = new Set<string>()
  const owners = new Map<string, string>()
  const revisions = new Set<number>()
  const inventory = new Map<string, { acquired: bigint; cost: bigint; remaining: bigint }>()
  const incomplete = new Set<string>()
  const unsettled = new Set<string>()
  let committed = 0n
  for (const order of data.orders) {
    verify(
      data.assets.includes(order.asset) &&
        data.strategies[order.draft] === order.terms_id &&
        order.control <= data.control &&
        (order.status === "disputed") === !!order.conflict &&
        !ids.has(order.operation)
    )
    const trace = order.trace
    const stamp = trace.admitted
    verify(
      /^0x[0-9a-f]{64}$/.test(trace.condition) &&
        [0, 1].includes(trace.outcome_index) &&
        Number.isSafeInteger(order.source_ms) &&
        Number.isSafeInteger(trace.received_ms) &&
        Number.isSafeInteger(trace.earliest_ms) &&
        Number.isSafeInteger(trace.latest_ms) &&
        order.source_ms <= trace.received_ms &&
        trace.received_ms <= trace.earliest_ms &&
        trace.earliest_ms <= trace.latest_ms &&
        trace.attempts === (stamp ? 1 : 0) &&
        !!stamp === (order.status !== "withheld" && order.status !== "reserved") &&
        (!stamp ||
          (Number.isSafeInteger(stamp.latest_ms) &&
            Number.isSafeInteger(stamp.earliest_ms) &&
            stamp.generation <= data.generation &&
            stamp.earliest_ms >= trace.earliest_ms &&
            stamp.latest_ms >= trace.latest_ms &&
            stamp.earliest_ms <= stamp.latest_ms &&
            stamp.latest_ms < order.expires_ms)) &&
        (trace.checked_at === null || instant(trace.checked_at) !== undefined)
    )
    for (const change of trace.corrections) {
      verify(
        Number.isSafeInteger(change.posting) &&
          change.posting > 0 &&
          change.posting <= data.through &&
          !revisions.has(change.posting) &&
          (change.change !== "void" ||
            order.fills.some((f) => f.trade === change.reference && f.kind === "void"))
      )
      revisions.add(change.posting)
    }
    ids.add(order.operation)
    const sale = order.side === "SELL"
    verify(
      sale === !!order.opening && (!sale || (exact(order.amount) === 0n && !!order.exit_reason))
    )
    const opening = order.position_id
    const basis = order.position_before
    const parent = data.orders.find((row) => row.operation === opening)
    verify(
      parent &&
        parent.side === "BUY" &&
        parent.position_id === parent.operation &&
        parent.asset === order.asset &&
        parent.draft === order.draft &&
        parent.revision === order.revision &&
        parent.terms_id === order.terms_id &&
        parent.trace.condition === trace.condition &&
        parent.trace.outcome_index === trace.outcome_index &&
        // Every subject is bound to this wallet, session and lifetime above.
        parent.subject.revision <= order.subject.revision &&
        parent.leader === order.leader &&
        parent.name === order.name &&
        (sale ? opening === order.opening : true) &&
        (opening === order.operation
          ? basis === null
          : basis &&
            exact(basis.acquired) >= exact(basis.remaining) &&
            exact(basis.remaining) > 0n &&
            (!sale || exact(order.quantity) <= exact(basis.remaining)))
    )
    for (const skip of trace.skipped_sales) {
      verify(
        opening === order.operation &&
          Number.isSafeInteger(skip.posting) &&
          skip.posting > 0 &&
          skip.posting <= data.through &&
          !revisions.has(skip.posting) &&
          Number.isSafeInteger(skip.source_ms) &&
          exact(skip.sold) > 0n &&
          exact(skip.sold) <= exact(skip.before)
      )
      revisions.add(skip.posting)
    }
    if (order.cancelled_by) verify(order.status === "withheld" && !order.ioc_cancelled)
    const reserved = exact(order.reserve)
    let held = 0n,
      cost = 0n,
      matched = 0n,
      fees = 0n
    for (const fill of order.fills) {
      const key = fill.venue_order + "/" + fill.trade
      const value = exact(fill.cost)
      verify(
        (!owners.has(fill.venue_order) || owners.get(fill.venue_order) === order.operation) &&
          fill.venue_order === order.fills[0].venue_order &&
          !trades.has(key) &&
          exact(fill.quantity) > 0n &&
          exact(fill.price) > 0n &&
          fill.side === order.side &&
          (sale
            ? exact(fill.price) >= exact(order.limit)
            : exact(fill.price) <= exact(order.limit)) &&
          value * unit ===
            exact(fill.price) * exact(fill.quantity) + (sale ? -1n : 1n) * exact(fill.fee) * unit
      )
      owners.set(fill.venue_order, order.operation)
      trades.add(key)
      matched += exact(fill.quantity)
      fees += exact(fill.fee)
      if (!sale) cost += value
      if (!sale && fill.kind !== "void") held += value
    }
    if (order.status !== "withheld") {
      if (order.status !== "closed" || order.fills.some((f) => f.kind === "fill")) {
        incomplete.add(opening)
        unsettled.add(order.operation)
      }
      for (const row of order.fills)
        if (row.kind === "settled") {
          const position = inventory.get(opening) ?? { acquired: 0n, cost: 0n, remaining: 0n }
          if (!sale) {
            position.acquired += exact(row.quantity)
            position.cost += exact(row.cost)
          }
          position.remaining += (sale ? -1n : 1n) * exact(row.quantity)
          inventory.set(opening, position)
        }
    }
    if (order.status === "closed" || order.status === "settling")
      verify((order.status === "settling") === order.fills.some((f) => f.kind === "fill"))
    const closed =
      order.status === "closed" || order.status === "settling" || order.status === "withheld"
    verify(
      matched <= exact(order.quantity) &&
        fees <= exact(order.fee_ceiling) &&
        cost + reserved <= exact(order.amount) &&
        (closed
          ? reserved === 0n
          : order.status === "disputed" || reserved + cost === exact(order.amount)) &&
        (order.status !== "withheld" || matched === 0n)
    )
    committed += held + reserved
  }
  verify(
    data.progress.outstanding === unsettled.size &&
      (data.progress.oldest !== null) === unsettled.size > 0
  )
  for (const order of data.orders) {
    const held = inventory.get(order.operation)
    verify(!held || held.remaining >= 0n)
    const basis = order.holding
    verify(
      !held || incomplete.has(order.operation)
        ? basis === null
        : basis &&
            exact(basis.remaining) === held.remaining &&
            exact(basis.acquired) === held.acquired &&
            exact(basis.cost) === held.cost
    )
  }
  const cap = exact(data.maximum)
  verify(
    committed === exact(data.committed) &&
      exact(data.remaining) === (cap > committed ? cap - committed : 0n)
  )
  const original =
    unsettled.values().next().value ??
    data.orders.find((o) => o.holding && exact(o.holding.remaining) > 0n)?.operation
  return { ...data, original, orders: data.orders.map(withVerifiedComparison) }
}
export async function activity(body: Subject, signal: AbortSignal) {
  return checked(body, (await accountActivity({ ...policy(signal), body })).data)
}
export function matchesQuote(quote: ProposedOrder, data: Activity) {
  const { wallet, session, revision, lifetime } = data
  if (
    !data.assets.includes(quote.asset) ||
    data.control !== quote.control ||
    !identical(quote.subject, { wallet, session, revision, lifetime })
  )
    return false
  if (!quote.position_before) return !quote.opening
  return data.orders.some(
    (o) =>
      o.operation === quote.position_id &&
      o.terms_id === quote.terms_id &&
      o.asset === quote.asset &&
      o.draft === quote.draft &&
      o.revision === quote.revision &&
      o.name === quote.name &&
      o.leader === quote.leader &&
      identical(o.holding, quote.position_before)
  )
}
export async function preview(body: Exercise) {
  const { data } = await accountProposal({ ...policy(), body })
  if (!identical(data.subject, body.subject))
    throw new UnverifiedScope("Check the original account before using these readings.")
  verify(
    data.operation === body.operation &&
      data.draft === body.draft &&
      data.terms_id === body.terms_id &&
      data.revision === body.revision &&
      (data.opening ?? null) === (body.opening ?? null) &&
      (data.side === "SELL") === !!body.opening &&
      (data.position_before
        ? exact(data.position_before.remaining) > 0n &&
          exact(data.position_before.acquired) >= exact(data.position_before.remaining) &&
          (!body.opening ||
            (data.position_id === body.opening &&
              exact(data.position_before.remaining) >= exact(data.quantity)))
        : data.position_id === data.operation && !body.opening) &&
      exact(data.amount) <= exact(data.available) &&
      exact(data.quantity) >= exact(data.minimum) &&
      (body.opening
        ? exact(data.amount) === 0n
        : exact(data.quantity) * exact(data.limit) <= exact(data.amount) * unit)
  )
  return data
}
export async function command(body: Command) {
  return checked(body.subject, (await accountCommand({ ...policy(), body })).data)
}
