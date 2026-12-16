import { runs, runExport } from "@/generated/api/sdk.gen"
import {
  postedFlows,
  flowFields,
  consistentCash,
  consistentSpendable,
  consistentFlows,
  utcBounds,
} from "@/domain/interval"
import { verifiedRun } from "@/domain/run"
import { exact } from "@/domain/strategy"
import { identical } from "@/platform/transport/values"
import { policy, ReadError } from "@/platform/transport/client"
import type { Balance, RunExportResponse, RunResponse } from "@/generated/api/types.gen"

export async function directory(signal: AbortSignal, cursor?: string) {
  const page = (await runs({ ...policy(signal), query: cursor ? { cursor } : {} })).data
  if (
    new Set(page.runs.map((r) => r.id)).size !== page.runs.length ||
    (page.next_cursor && page.next_cursor === cursor)
  )
    throw new ReadError("The simulation list could not be verified.")
  return page
}

function covered(result: RunExportResponse) {
  const coverage =
    "period" in result ? result.period.observation_coverage : result.observation_coverage
  const { public_polls: polls } = coverage
  const receipts = result.journal.filter((row) => row.kind === "public_poll")
  const count = receipts.length
  if (
    coverage.source !== result.config.source ||
    coverage.recorded_observations !==
      result.journal.filter((row) => row.kind === "observed").length ||
    coverage.gap_declarations !== result.journal.filter((row) => row.kind === "gap").length
  )
    return false
  if (!polls) return count === 0
  let incomplete = 0,
    duplicates = 0,
    first = Infinity,
    last = -Infinity
  for (const { occurred_ms, evidence } of receipts) {
    if (evidence.duplicates > evidence.count) return false
    incomplete += Number(evidence.clipped)
    duplicates += evidence.duplicates
    first = Math.min(first, occurred_ms)
    last = Math.max(last, occurred_ms)
  }
  return (
    polls.completed === count &&
    polls.page_receipts === count &&
    polls.duplicate_receipts === count &&
    polls.incomplete_pages === (count ? incomplete : null) &&
    polls.duplicate_deliveries === (count ? duplicates : null) &&
    polls.first_receipt_ms === (count ? first : null) &&
    polls.last_receipt_ms === (count ? last : null)
  )
}

function verifiedBoundary(balance: Balance, allocation: string) {
  const assets = Object.values(balance.assets)
  return (
    exact(balance.allocated_usd) === exact(allocation) &&
    consistentCash(balance, balance.cash_usd, allocation) &&
    consistentSpendable(
      balance.cash_usd,
      balance.reserved_usd,
      balance.spendable_usd,
      balance.disputed
    ) &&
    (balance.pending_intents > 0 || exact(balance.reserved_usd) === 0n) &&
    (["fees_usd", "returned_usd", "receivable_usd"] as const).every(
      (key) => assets.reduce((sum, asset) => sum + exact(asset[key]), 0n) === exact(balance[key])
    )
  )
}

// Poll attempts may change without a journal posting. Compare only booked facts.
function booked({ state, entry_approvals }: RunResponse) {
  const { cash, fees, reserved, pending, lots, receivables, disputes } = state
  return { cash, fees, reserved, pending, lots, receivables, disputes, entry_approvals }
}

function postings(
  journal: RunExportResponse["journal"],
  intents: Map<string, RunExportResponse["intents"][number]>,
  budget?: string,
  through = Infinity
) {
  const posted = postedFlows()
  let approvals = 0
  let last = 0
  for (const row of journal) {
    if (row.seq > through) break
    last = row.seq
    if (row.kind === "matched") {
      const order = intents.get(row.evidence.intent_id)?.intent
      if (!order) throw new ReadError("The matched order is missing.")
      posted.match(order.side, row.evidence)
      if (budget !== undefined && posted.cash(budget) !== exact(row.evidence.settled_cash_usd))
        throw new ReadError("The recorded cash after a match is inconsistent.")
    } else if (row.kind === "modeled_capital_return") posted.returned(row.evidence.amount)
    else if (row.kind === "approved" && row.evidence.side === "BUY") approvals++
  }
  return { posted, approvals, last }
}

function consistentSnapshot(snapshot: RunResponse, posted: ReturnType<typeof postedFlows>) {
  return (
    posted.sums.fees_usd === exact(snapshot.state.fees) &&
    posted.cash(snapshot.config.budget) === exact(snapshot.state.cash)
  )
}

export async function report(
  signal: AbortSignal,
  run: string,
  dates?: { from: string; through: string },
  link?: import("@/generated/api/types.gen").WorkspaceResponse["linked_runs"][number],
  prior?: RunExportResponse
): Promise<RunExportResponse> {
  const result = (await runExport({ ...policy(signal), query: { run, ...dates } })).data
  const snapshot = "period" in result ? result.snapshot_at_export : result
  const intents = new Map(result.intents.map((item) => [item.intent.id, item]))
  const lifetime = !("period" in result)
  if (lifetime || result.period.activity) {
    const { posted } = postings(
      result.journal,
      intents,
      lifetime ? result.config.budget : undefined
    )
    if (
      lifetime
        ? !consistentSnapshot(result, posted)
        : flowFields.some((key) => posted.sums[key] !== exact(result.period.activity![key]))
    )
      throw new ReadError(
        lifetime
          ? "Cash or fees do not match the recorded activity."
          : "The period totals do not match the recorded activity."
      )
  }
  if ("period" in result) {
    const { opening, closing, activity, start_ms, end_exclusive_ms } = result.period
    const allocation = (boundary: number) =>
      result.config.start_ms < boundary ? result.config.budget : "0"
    if (
      !!closing !== !!activity ||
      (opening && !verifiedBoundary(opening, allocation(start_ms))) ||
      (activity &&
        (!opening ||
          !closing ||
          !verifiedBoundary(closing, allocation(end_exclusive_ms)) ||
          !consistentFlows(opening, closing, activity) ||
          exact(closing.allocated_usd) - exact(opening.allocated_usd) !==
            exact(activity.allocated_usd) ||
          exact(closing.cash_usd) - exact(opening.cash_usd) !==
            (activity.cash_usd.startsWith("-")
              ? -exact(activity.cash_usd.slice(1))
              : exact(activity.cash_usd))))
    )
      throw new ReadError("The period totals do not match the recorded activity.")
  }
  const last = result.journal.findLast(
    (row) => row.kind !== "observed" && row.kind !== "public_poll"
  )
  const observation = result.journal.findLast((row) => row.kind === "observed")
  const events = new Map(result.observations.map(({ event }) => [event.id, event]))
  const window = dates && utcBounds(dates)
  const outside = (t: number) =>
    !Number.isSafeInteger(t) || (!!window && (t < window.start || t >= window.end))
  // The SQL journal is append-only. Compare only the intersection of both snapshots.
  if (!lifetime && prior && !("period" in prior)) {
    const priorEnd = prior.journal.at(-1)?.seq ?? 0
    const end = result.period.journal_through_seq ?? 0
    if (priorEnd === end && !identical(booked(prior), booked(snapshot)))
      throw new ReadError("The export snapshot conflicts with the verified journal.")
    if (end < priorEnd) {
      const prefix = postings(
        prior.journal,
        new Map(prior.intents.map((item) => [item.intent.id, item])),
        prior.config.budget,
        end
      )
      if (
        prefix.last !== end ||
        prefix.approvals !== snapshot.entry_approvals ||
        !consistentSnapshot(snapshot, prefix.posted)
      )
        throw new ReadError("The export snapshot conflicts with the verified journal.")
    }
    const through = Math.min(priorEnd, end)
    let index = 0
    for (const row of prior.journal) {
      if (row.seq > through) break
      if (!outside(row.occurred_ms) && !identical(row, result.journal[index++]))
        throw new ReadError("The period conflicts with the verified journal.")
    }
    if ((result.journal[index]?.seq ?? Infinity) <= through)
      throw new ReadError("The period conflicts with the verified journal.")
  }
  const matches = (row: RunExportResponse["journal"][number] | undefined, value: unknown) =>
    identical(
      row ? { kind: row.kind, occurred_ms: row.occurred_ms, evidence: row.evidence } : null,
      value
    )
  if (
    (link &&
      (link.draft_id !== snapshot.config.draft?.id ||
        link.draft_revision !== snapshot.config.draft.revision ||
        link.address !== snapshot.config.leader ||
        link.name !== snapshot.config.draft.name ||
        link.start_ms !== snapshot.config.start_ms)) ||
    (prior && !identical(result.config, prior.config)) ||
    !covered(result) ||
    !verifiedRun(snapshot, "period" in result ? undefined : result.intents.length) ||
    !identical(result.config, snapshot.config) ||
    (!("period" in result) &&
      (!matches(last, snapshot.latest_decision) ||
        !matches(observation, snapshot.last_observation))) ||
    intents.size !== result.intents.length ||
    result.intents.some(({ intent }) => {
      const event = events.get(intent.source_id)
      return (
        outside(intent.received_ms) ||
        (!!event &&
          (event.received_ms !== intent.received_ms ||
            event.source_ms !== intent.source_entry_ms ||
            event.asset !== intent.asset ||
            event.side !== intent.side))
      )
    }) ||
    result.journal.some((row) => {
      if (outside(row.occurred_ms)) return true
      if (row.kind === "approved" && !identical(intents.get(row.evidence.id)?.intent, row.evidence))
        return true
      if (row.kind === "matched") {
        const posting = intents.get(row.evidence.intent_id)
        return (
          !!posting &&
          (posting.intent.received_ms !== row.occurred_ms ||
            !identical(posting.result, row.evidence.result))
        )
      }
      if (row.kind === "skipped") {
        const event = events.get(row.evidence.source_id)
        if (event && event.received_ms !== row.occurred_ms) return true
      }
      if (row.kind === "activated") return !identical(row.evidence, result.config)
      if (row.kind === "skipped" && row.evidence.required_entry_usd !== undefined)
        return (
          row.evidence.required_entry_usd !== result.config.entry ||
          exact(row.evidence.spendable_usd) >= exact(result.config.entry)
        )
      if (row.kind === "observed") {
        const event = events.get(row.evidence.source_id)
        return (
          !event ||
          event.asset !== row.evidence.asset ||
          event.side !== row.evidence.action ||
          event.received_ms !== row.occurred_ms
        )
      }
      return false
    }) ||
    result.run !== run ||
    snapshot.run !== run ||
    result.config.mode !== "shadow" ||
    ("period" in result
      ? !dates ||
        !window ||
        result.period.first_utc !== dates.from ||
        result.period.last_utc !== dates.through ||
        result.period.start_ms !== window.start ||
        result.period.end_exclusive_ms !== window.end ||
        (result.journal.at(-1)?.seq ?? 0) > (result.period.journal_through_seq ?? 0) ||
        (result.period.opening?.cash_usd ?? null) !== result.period.opening_cash_usd ||
        (result.period.closing?.cash_usd ?? null) !== result.period.closing_cash_usd ||
        (result.period.activity?.cash_usd ?? null) !== result.period.cash_change_usd ||
        (result.period.activity?.fees_usd ?? null) !== result.period.modeled_fees_usd
      : !!dates) ||
    result.journal.some(
      (r, i, rows) => !Number.isSafeInteger(r.seq) || (i > 0 && rows[i - 1].seq >= r.seq)
    ) ||
    result.observations.some(({ event }) => event.leader !== result.config.leader) ||
    events.size !== result.observations.length ||
    result.observations.some(({ event }) => outside(event.received_ms))
  )
    throw new ReadError("This report does not match the requested simulation or period.")
  return result
}
