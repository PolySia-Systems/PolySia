import { queryOptions } from "@tanstack/react-query"
import { workspaceQuery } from "./query"
import { entryHistory, closedResult } from "@/domain/follower"
export type Report = RunExportResponse
import { runs, runExport } from "@/generated/api/sdk.gen"
import {
  postedFlows,
  flowFields,
  consistentCash,
  consistentSpendable,
  consistentFlows,
  utcBounds,
  type Interval,
} from "@/domain/interval"
import { verifiedRun, matchedAmounts } from "@/domain/run"
import { exact } from "@/domain/amounts"
import { identical } from "@/platform/transport/values"
import { connected, policy, ReadError } from "@/platform/transport/client"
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

function coverageEvidence(source: RunResponse["config"]["source"]) {
  let observations = 0,
    gaps = 0,
    count = 0,
    incomplete = 0,
    duplicates = 0,
    first = Infinity,
    last = -Infinity
  return {
    record(row: JournalRow) {
      if (row.kind === "observed") observations++
      if (row.kind === "gap") gaps++
      if (row.kind !== "public_poll") return
      if (row.evidence.duplicates > row.evidence.count)
        throw new ReadError("The poll receipt has more duplicates than deliveries.")
      count++
      incomplete += Number(row.evidence.clipped)
      duplicates += row.evidence.duplicates
      first = Math.min(first, row.occurred_ms)
      last = Math.max(last, row.occurred_ms)
    },
    matches(coverage: RunResponse["observation_coverage"]) {
      const { public_polls: polls } = coverage
      if (
        coverage.source !== source ||
        coverage.recorded_observations !== observations ||
        coverage.gap_declarations !== gaps
      )
        return false
      if (!polls) return count === 0
      return (
        polls.completed === count &&
        polls.page_receipts === count &&
        polls.duplicate_receipts === count &&
        polls.incomplete_pages === (count ? incomplete : null) &&
        polls.duplicate_deliveries === (count ? duplicates : null) &&
        polls.first_receipt_ms === (count ? first : null) &&
        polls.last_receipt_ms === (count ? last : null)
      )
    },
  }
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

// Compare the facts bound by shadow_store.control_version, excluding transient poll attempts.
function controls({ state, resume_blocker }: RunResponse) {
  const {
    generation,
    supervised,
    paused,
    gap,
    floor_ms,
    interrupted_ms,
    recovered_ms,
    capacity_reached,
    intent_limit,
    disputes,
  } = state
  return {
    resume_blocker,
    generation,
    supervised,
    paused,
    gap,
    floor_ms,
    interrupted_ms,
    recovered_ms,
    capacity_reached,
    intent_limit,
    disputes,
  }
}

function booked({
  state,
  entry_approvals,
  latest_decision,
  last_observation,
  last_gap,
}: RunResponse) {
  const { cash, fees, reserved, pending, lots, receivables } = state
  return {
    cash,
    fees,
    reserved,
    pending,
    lots,
    receivables,
    entry_approvals,
    latest_decision,
    last_observation,
    last_gap,
  }
}

function consistentVersion(known: RunResponse, snapshot: RunResponse, sameCutoff: boolean) {
  return (
    (!sameCutoff || identical(booked(known), booked(snapshot))) &&
    ((!sameCutoff && known.control_version !== snapshot.control_version) ||
      identical(controls(known), controls(snapshot)))
  )
}

type JournalRow = RunExportResponse["journal"][number]
type PeriodReport = Extract<RunExportResponse, { period: unknown }>

function matches(row: JournalRow | undefined, value: unknown) {
  return identical(
    row ? { kind: row.kind, occurred_ms: row.occurred_ms, evidence: row.evidence } : null,
    value
  )
}

// Only a full, ordered run journal can witness the export snapshot. Economic time
// selects the two UTC flow sets, never the control state or a posting's cash receipt.
function verifyJournal(ledger: RunExportResponse, snapshot: RunResponse, dated?: PeriodReport) {
  const { config, state } = snapshot
  const period = dated?.period
  const through = period?.journal_through_seq ?? Infinity
  // Verify sparse midnight witnesses against the same immutable prefix as the download.
  const day = 86400000
  const checkpoints = new Map<
    number,
    { cash: bigint; units: bigint; pending: number; due: bigint; dispute: boolean }
  >()
  let lastEvidence = config.start_ms
  const coverage = coverageEvidence(config.source)
  const intervalCoverage = period && coverageEvidence(config.source)
  const budget = exact(config.budget)
  const posted = postedFlows()
  const opening = period?.opening && postedFlows()
  const activity = period?.activity && postedFlows()
  const receivables = new Map<string, bigint>()
  // A resolved lot and a sale down to zero shares have different settlement evidence.
  const holdings = new Map<string, bigint | null>()
  const disputes: NonNullable<typeof state.disputes> = {}
  let decision: JournalRow | undefined,
    observation: JournalRow | undefined,
    lastGap: JournalRow | undefined
  let pending: Extract<JournalRow, { kind: "approved" }>["evidence"] | undefined
  let poll: Extract<JournalRow, { kind: "public_poll" }> | undefined
  let interrupted: number | undefined, recovered: number | undefined
  let resolutions: typeof state.latest_resolution_evidence
  let approvals = 0,
    index = 0,
    generation = 0,
    floor = config.start_ms
  let supervised = false
  const entries = entryHistory(dated)
  const admission = entries.state
  const conflict = () => new ReadError("The export snapshot conflicts with the verified journal.")
  const first = ledger.journal[0]
  if (first?.kind !== "activated" || first.occurred_ms !== floor) throw conflict()
  for (const row of ledger.journal) {
    if (row.seq > through) break
    const { kind, occurred_ms: when, evidence } = row
    entries.record(row)
    const inWindow = period && when >= period.start_ms && when < period.end_exclusive_ms
    if (dated && inWindow && !identical(row, dated.journal[index++]))
      throw new ReadError("The period conflicts with the verified journal.")
    const at = (Math.floor(when / day) + 1) * day
    const mark = checkpoints.get(at) ?? { cash: 0n, units: 0n, pending: 0, due: 0n, dispute: false }
    if (
      period &&
      when < period.end_exclusive_ms &&
      [
        "activated",
        "approved",
        "matched",
        "modeled_resolution",
        "settlement_disputed",
        "modeled_capital_return",
        "unsent_entry_suppressed",
        "unsent_sale_suppressed",
      ].includes(kind)
    )
      checkpoints.set(at, mark)
    if (["observed", "public_poll", "matched", "modeled_capital_return"].includes(kind))
      lastEvidence = Math.max(lastEvidence, when)
    coverage.record(row)
    if (inWindow) intervalCoverage?.record(row)
    const flows = inWindow ? activity : period && when < period.start_ms ? opening : undefined
    if (kind === "public_continuity") {
      if (
        config.source !== "public" ||
        evidence.previous_ms !== Math.max(floor, poll?.occurred_ms ?? 0)
      )
        throw conflict()
      if (evidence.status === "interrupted") interrupted ??= when
      else {
        if (evidence.status === "recovered") {
          if (interrupted === undefined || when < interrupted) throw conflict()
          recovered = when
        }
        interrupted = undefined
      }
      if (evidence.resolutions) resolutions = evidence.resolutions
      continue
    }
    if (kind === "public_poll") {
      if (config.source !== "public" || interrupted !== undefined) throw conflict()
      resolutions = row.evidence.resolutions
      poll = row
      continue
    }
    if (kind === "observed") {
      observation = row
      continue
    }
    decision = row
    switch (kind) {
      case "activated":
        if (row !== first) throw conflict()
        mark.cash += budget
        break
      case "subscription_started":
      case "subscription_stopped": {
        const enabled = kind === "subscription_started"
        if (config.source !== "public" || enabled === supervised) throw conflict()
        supervised = enabled
        floor = Math.max(floor, when)
        generation++
        if (evidence.generation !== generation || evidence.paused !== admission.paused)
          throw conflict()
        break
      }
      case "restored_paused":
        supervised = false
        generation++
        if (evidence.generation !== generation || evidence.pending !== (pending?.id ?? null))
          throw conflict()
        break
      case "resume":
        if (admission.capacityReached || admission.intentLimit || Object.keys(disputes).length)
          throw conflict()
        floor = when
        if (evidence.floor_ms !== floor) throw conflict()
        break
      case "pause":
        if (evidence.floor_ms !== floor) throw conflict()
        break
      case "gap":
        if ("floor_ms" in evidence && evidence.floor_ms !== floor) throw conflict()
        lastGap = row
        break
      case "settlement_disputed":
        mark.dispute = true
        disputes[evidence.asset] = evidence
        break
      case "skipped":
        if (
          evidence.spendable_usd !== undefined &&
          exact(evidence.spendable_usd) !== posted.cash(budget)
        )
          throw conflict()
        if (evidence.intent_limit) {
          if (
            snapshot.entry_capacity.remaining_approvals !== 0 ||
            approvals !== snapshot.entry_approvals
          )
            throw conflict()
        }
        break
      case "approved":
        if (pending) throw conflict()
        mark.pending++
        pending = evidence
        if (evidence.side === "BUY") approvals++
        break
      case "matched": {
        if (!pending || pending.id !== evidence.intent_id) throw conflict()
        const asset = pending.asset
        const lot = state.lots[asset]
        if (!lot) throw conflict()
        const match = matchedAmounts(pending, evidence)
        if (!match) throw conflict()
        const { filled: units, gross, fee } = match
        if (pending.side === "BUY") {
          if (
            holdings.has(asset) ||
            exact(lot.original_size) !== units ||
            exact(lot.cost_basis_usd) !== gross + fee ||
            lot.source_entry_ms !== pending.source_entry_ms ||
            lot.condition !== pending.condition ||
            lot.outcome_index !== pending.outcome_index
          )
            throw conflict()
          holdings.set(asset, units)
        } else {
          const held = holdings.get(asset)
          if (held == null || units > held) throw conflict()
          holdings.set(asset, held - units)
        }
        mark.pending--
        const sign = pending.side === "BUY" ? 1n : -1n
        mark.units += units * sign
        mark.cash -= gross * sign + fee
        posted.match(pending.side, match)
        flows?.match(pending.side, match)
        pending = undefined
        if (posted.cash(budget) !== exact(evidence.settled_cash_usd))
          throw new ReadError("The recorded cash after a match is inconsistent.")
        break
      }
      case "unsent_entry_suppressed":
      case "unsent_sale_suppressed":
        mark.pending--
        if (
          !pending ||
          pending.id !== evidence.intent_id ||
          (pending.side === "BUY") !== (kind === "unsent_entry_suppressed")
        )
          throw conflict()
        pending = undefined
        break
      case "modeled_resolution": {
        if (holdings.get(evidence.asset) == null) throw conflict()
        mark.units -= holdings.get(evidence.asset)!
        const due = exact(evidence.value)
        mark.due += due
        holdings.set(evidence.asset, null)
        receivables.set(evidence.asset, due)
        break
      }
      case "modeled_capital_return": {
        const amount = exact(evidence.amount)
        if (receivables.get(evidence.asset) !== amount) throw conflict()
        receivables.delete(evidence.asset)
        mark.due -= amount
        mark.cash += amount
        posted.returned(amount)
        flows?.returned(amount)
        break
      }
    }
  }
  if (dated && index !== dated.journal.length)
    throw new ReadError("The period conflicts with the verified journal.")
  if (
    period?.opening &&
    opening &&
    flowFields.some((key) => opening.sums[key] !== exact(period.opening![key]))
  )
    throw new ReadError("The opening balance conflicts with the verified journal.")
  if (
    period?.activity &&
    activity &&
    flowFields.some((key) => activity.sums[key] !== exact(period.activity![key]))
  )
    throw new ReadError("The period totals do not match the recorded activity.")
  if (period && !period.evidence_issue) {
    const points = period.equity.boundaries
    const times = new Set(points.map((p) => p.at_ms))
    const after = (Math.floor(lastEvidence / day) + 1) * day
    const changes = [...checkpoints.keys()].sort((a, b) => a - b)
    const needed = [period.start_ms, period.end_exclusive_ms, ...changes, after]
    if (
      times.size !== points.length ||
      needed.some((t) => t >= period.start_ms && t <= period.end_exclusive_ms && !times.has(t))
    )
      throw conflict()
    let cash = 0n,
      units = 0n,
      due = 0n,
      unresolved = 0,
      disputed = false,
      i = 0,
      previous = -1
    for (const point of points) {
      const t = point.at_ms
      if (t <= previous || t % day || t < period.start_ms || t > period.end_exclusive_ms)
        throw conflict()
      previous = t
      while (i < changes.length && changes[i] <= t) {
        const delta = checkpoints.get(changes[i++])!
        cash += delta.cash
        units += delta.units
        due += delta.due
        unresolved += delta.pending
        disputed ||= delta.dispute
      }
      const clear =
        t >= config.start_ms && t <= lastEvidence && !disputed && !units && !due && !unresolved
      if (
        exact(point.allocation_usd) !== (t > config.start_ms ? budget : 0n) ||
        (point.equity_usd !== null) !== (point.status === "verified flat") ||
        (point.equity_usd !== null && (!clear || exact(point.equity_usd) !== cash)) ||
        (clear && period.cash_receipts.missing === 0 && point.equity_usd === null)
      )
        throw conflict()
    }
  }
  for (const { asset, amount } of state.receivables) {
    if (receivables.get(asset) !== exact(amount)) throw conflict()
    receivables.delete(asset)
  }
  if (
    receivables.size ||
    holdings.size !== Object.keys(state.lots).length ||
    Object.entries(state.lots).some(([asset, lot]) => {
      const units = holdings.get(asset)
      return (
        units === undefined ||
        lot.resolved !== (units === null) ||
        (units ?? 0n) !== exact(lot.size)
      )
    }) ||
    !coverage.matches(snapshot.observation_coverage) ||
    (period && !intervalCoverage?.matches(period.observation_coverage)) ||
    approvals !== snapshot.entry_approvals ||
    posted.sums.fees_usd !== exact(state.fees) ||
    posted.cash(budget) !== exact(state.cash) ||
    (pending?.id ?? null) !== state.pending ||
    exact(pending?.reserve ?? "0") !== exact(state.reserved) ||
    generation !== state.generation ||
    supervised !== state.supervised ||
    admission.paused !== state.paused ||
    admission.gap !== state.gap ||
    floor !== state.floor_ms ||
    admission.capacityReached !== !!state.capacity_reached ||
    admission.intentLimit !== !!state.intent_limit ||
    !identical(disputes, state.disputes ?? {}) ||
    (poll?.occurred_ms ?? null) !== state.last_poll_ms ||
    interrupted !== state.interrupted_ms ||
    recovered !== state.recovered_ms ||
    !identical(resolutions, state.latest_resolution_evidence) ||
    !matches(decision, snapshot.latest_decision) ||
    !matches(observation, snapshot.last_observation) ||
    !matches(lastGap, snapshot.last_gap)
  )
    throw conflict()
  const days = entries.finish()
  return { days, facts: dated && days ? closedResult(dated, ledger, days) : undefined }
}

type VerifiedReport = { raw: Report } & ReturnType<typeof verifyJournal>

function sameDatedEvidence(a: PeriodReport, b: PeriodReport) {
  const x = a.period.journal_through_seq
  const y = b.period.journal_through_seq
  if (!x || !y || a.run !== b.run || !identical(a.config, b.config)) return false
  // A genuine earlier export can still be checked against the full journal.
  // Both directions must describe exactly the same rows up to the shared cutoff.
  const [early, late] = x <= y ? [a, b] : [b, a]
  const next = late.journal[early.journal.length]
  return (
    (!next || next.seq > Math.min(x, y)) &&
    early.journal.every((row, i) => identical(row, late.journal[i])) &&
    consistentVersion(a.snapshot_at_export, b.snapshot_at_export, x === y)
  )
}

async function report(
  signal: AbortSignal,
  run: string,
  dates: Interval | undefined,
  link: import("@/generated/api/types.gen").WorkspaceResponse["linked_runs"][number] | undefined,
  cached: (window?: Interval) => RunExportResponse | undefined,
  refresh: () => Promise<RunExportResponse>
): Promise<VerifiedReport> {
  const result = (await runExport({ ...policy(signal), query: { run, ...dates } })).data
  signal.throwIfAborted()
  const prior = cached()
  // Check the two dated exports directly. A separately refreshed lifetime
  // ledger cannot rewrite a receipt or decide which terms were verified.
  const retained = dates && cached(dates)
  if (
    retained &&
    "period" in retained &&
    "period" in result &&
    !sameDatedEvidence(retained, result)
  )
    throw new ReadError("The export snapshot conflicts with the verified journal.")
  const snapshot = "period" in result ? result.snapshot_at_export : result
  const intents = new Map(result.intents.map((item) => [item.intent.id, item]))
  const lifetime = !("period" in result)
  if (
    lifetime &&
    (result.journal[0]?.kind !== "activated" ||
      prior?.journal.some((row, i) => !identical(row, result.journal[i])) ||
      (prior &&
        !("period" in prior) &&
        !consistentVersion(prior, result, prior.journal.length === result.journal.length)))
  )
    throw new ReadError(
      "The simulation history is incomplete or conflicts with the verified journal."
    )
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
  const events = new Map(result.observations.map(({ event }) => [event.id, event]))
  const window = dates && utcBounds(dates)
  const outside = (t: number) =>
    !Number.isSafeInteger(t) || (!!window && (t < window.start || t >= window.end))
  if (
    (link &&
      (link.draft_id !== snapshot.config.draft?.id ||
        link.draft_revision !== snapshot.config.draft.revision ||
        link.address !== snapshot.config.leader ||
        link.name !== snapshot.config.draft.name ||
        link.start_ms !== snapshot.config.start_ms)) ||
    (prior && !identical(result.config, prior.config)) ||
    !verifiedRun(snapshot, "period" in result ? undefined : result.intents.length) ||
    !identical(result.config, snapshot.config) ||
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
          !posting ||
          posting.intent.received_ms !== row.occurred_ms ||
          !identical(posting.result, row.evidence.result)
        )
      }
      if (row.kind === "skipped") {
        const event = events.get(row.evidence.source_id)
        if (event && event.received_ms !== row.occurred_ms) return true
      }
      if (row.kind === "activated") return !identical(row.evidence, result.config)
      if (row.kind === "skipped" && row.evidence.required_entry_usd !== undefined) {
        const { required_entry_usd: need, spendable_usd: available, reason } = row.evidence
        const fixed = (result.config.sizing?.mode ?? "fixed") === "fixed"
        if (available === undefined) return true
        const required = exact(need)
        return (
          exact(available) >= required ||
          (fixed
            ? need !== result.config.entry ||
              reason !== "fixed entry exceeds remaining spendable cash"
            : required > exact(result.config.entry) ||
              reason !== "target exceeds remaining spendable cash")
        )
      }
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
  if ("period" in result) {
    // The export snapshot is cumulative through this SQL record, independent of the UTC window.
    const end = result.period.journal_through_seq
    if (!end || end < 1 || !Number.isSafeInteger(end))
      throw new ReadError("The export has no verifiable journal cutoff.")
    // Sequence numbers are shared across runs. A larger last number alone does not prove coverage.
    const covers = (value: RunExportResponse) =>
      value.journal.findLast((row) => row.seq <= end)?.seq === end
    let ledger = prior
    if (!ledger || !covers(ledger)) {
      signal.throwIfAborted()
      connected()
      ledger = await refresh()
      signal.throwIfAborted()
      if (!covers(ledger))
        throw new ReadError("The verified journal does not cover this export yet.")
    }
    if ("period" in ledger || ledger.run !== run || !identical(ledger.config, result.config))
      throw new ReadError(
        "The verified journal belongs to a different simulation or configuration."
      )
    if (!consistentVersion(ledger, snapshot, ledger.journal.at(-1)?.seq === end))
      throw new ReadError("The export snapshot conflicts with the verified journal.")
    return { raw: result, ...verifyJournal(ledger, snapshot, result) }
  }
  return { raw: result, ...verifyJournal(result, snapshot) }
}

export const runsPrefix = ["runs"] as const
export const runsKey = (cursor?: string) => [...runsPrefix, cursor] as const
export const runExportPrefix = (id: string) => ["runExport", id] as const
const runExportKey = (id: string, dates?: Interval) => [...runExportPrefix(id), dates] as const

export function reportQuery(id: string, dates?: Interval) {
  return queryOptions({
    queryKey: runExportKey(id, dates),
    queryFn: ({ signal, client }): Promise<VerifiedReport> =>
      report(
        signal,
        id,
        dates,
        client
          .getQueryData(workspaceQuery.queryKey)
          ?.linked_runs.find((link) => link.run_id === id),
        (window) => client.getQueryData<VerifiedReport>(runExportKey(id, window))?.raw,
        async () => (await client.fetchQuery(reportQuery(id))).raw
      ),
    retry: false,
    staleTime: 0,
  })
}

function terms(config: RunResponse["config"]) {
  const { leader: _leader, draft: _draft, start_ms: _start, ...policy } = config
  return policy
}
export function matchingTerms(left: RunResponse["config"], right: RunResponse["config"]) {
  return identical(terms(left), terms(right))
}
