import type {
  InitialCapacity,
  ResolveWalletResponse,
  RunsResponse,
  RunResponse,
  RunExportResponse,
  ReplayEvent,
  JointStepResponse,
  JointReportResponse,
  JointPeriodResponse,
} from "@/generated/api/types.gen"

export const initial: InitialCapacity = {
  basis: "initial_budget",
  remaining_approvals: 64,
  hold: null,
  spendable_usd: "50.00",
  entry_usd: "5.00",
  cash_allowances: 10,
  full_allowance_entries: 10,
}
// @ts-expect-error A running balance cannot define an initial budget.
export const running: InitialCapacity = { ...initial, basis: "running_account" }
// @ts-expect-error The initial limit is exact.
export const depleted: InitialCapacity = { ...initial, remaining_approvals: 63 }
// @ts-expect-error Missing is distinct from a required null.
export const absent: InitialCapacity = { ...initial, hold: undefined }
// @ts-expect-error Unexpected fields are not a capacity.
export const extra: InitialCapacity = { ...initial, authority: true }
export const ambiguous: ResolveWalletResponse["wallet_type"] = null
export const directory = (page: RunsResponse) =>
  page.runs.map(({ id, last_poll_ms }) => [id, last_poll_ms])

export function inspectExport(report: RunExportResponse) {
  const snapshot = "period" in report ? report.snapshot_at_export : report
  const basis = "period" in report ? report.raw_intent_result_basis : snapshot.valuation
  const result: string | null =
    "period" in report ? report.period.decision_summary.follower_result_usd : null
  const receipts = report.journal.map((row) => {
    const sequence: number = row.seq
    if (row.kind === "approved")
      return [sequence, row.evidence.book.source_ms, row.evidence.reserve]
    if (row.kind === "matched")
      return [sequence, row.evidence.intent_id, row.evidence.settled_cash_usd]
    if (row.kind === "observed") return [sequence, row.evidence.source_id, row.evidence.action]
    return [sequence, row.kind, row.occurred_ms]
  })
  const inputs = report.observations.map(({ event }) => [
    event.id,
    event.asset,
    event.received_ms,
    event.source_ms,
    event.side === "RESOLVE" ? event.payout : event.book?.ask,
  ])
  const orders = report.intents.map(({ intent, result }) => {
    const reserve: string = intent.reserve
    const depth: string = intent.side === "BUY" ? intent.book.ask_size : intent.book.bid_size
    if (!result) return [intent.id, reserve, depth, "pending"]
    if ("suppressed" in result) return [intent.id, result.suppressed]
    return [
      intent.id,
      result.status,
      result.events,
      result.fills.map((fill) => {
        const price: string = fill.price
        return [fill.trade_id, fill.size, price]
      }),
    ]
  })
  return { basis, result, receipts, inputs, orders, cash: snapshot.state.cash }
}

export function inspectShared(
  account: JointReportResponse,
  step: JointStepResponse,
  report: JointPeriodResponse
) {
  const observations = "events" in account.request ? account.request.events : []
  const stepId: string = step.step_id
  const period = report.period
  if (period.status === "incomplete") return period.limitations
  return [
    stepId,
    observations.map((event) => event.id),
    period.closing.cash_usd,
    period.decisions.map(({ evidence, observation }) =>
      evidence.financial_effect === "match"
        ? evidence.result.fills.map((f) => f.price)
        : observation?.id
    ),
  ]
}

// @ts-expect-error Reserves are exact decimal strings.
export const numericReserve: RunExportResponse["intents"][number]["intent"]["reserve"] = 1
// @ts-expect-error Reports alone lack all three mandatory record collections.
export const incompleteExport = (report: RunResponse): RunExportResponse => report

// @ts-expect-error Unsupported activity is observable but cannot start a replay.
export const unsupported: ReplayEvent["side"] = "UNSUPPORTED"

const clocks = { tick: "0.01", minimum: "1", source_ms: 1000, received_ms: 1001 }
export const noQuote: ReplayEvent["book"] = { ...clocks, ask: null, bid_size: null }
export const oneSide: RunExportResponse["observations"][number]["event"]["book"] = {
  ...clocks,
  ask: "0.50",
  ask_size: "0",
}
// @ts-expect-error A quoted bid always has its depth.
export const missingBidDepth: ReplayEvent["book"] = { ...clocks, bid: "0.49" }
// @ts-expect-error An ask size cannot be paired with an unavailable price.
export const missingAsk: typeof oneSide = { ...clocks, ask: null, ask_size: "1" }

type SharedDecision = JointPeriodResponse["period"]["decisions"][number]
type Approval = Extract<SharedDecision, { kind: "approved" }>

export function inspectApproval(row: Approval) {
  const identity: string[] = [
    row.member,
    row.intent_id,
    row.source_id,
    row.asset,
    row.evidence.member,
  ]
  const terms: string[] =
    row.observation.side === "TICK"
      ? [row.evidence.reserve_usd]
      : [row.observation.price, row.observation.shares, row.evidence.reserve_usd]
  return { identity, terms, side: row.evidence.side }
}

export function inspectTrigger(row: Extract<Approval, { observation: { side: "TICK" } }>) {
  const side: "SELL" = row.evidence.side
  const bid: string = row.evidence.protection.bid
  return { side, bid }
}

export function retainedSales(
  report: Extract<RunExportResponse, { config: { policy: "exit_on_later_sale" } }>,
  account: JointReportResponse
) {
  const terms = report.observations.map(({ event }) => {
    if (event.side !== "SELL") return null
    const price: string = event.price
    const shares: string = event.shares
    return [price, shares]
  })
  const events =
    "events" in account.request
      ? account.request.events
      : "observations" in account.state
        ? account.state.observations
        : []
  for (const event of events) {
    if (event.side !== "SELL" || "sale_policy" in event) continue
    const price: string = event.price
    const shares: string = event.shares
    terms.push([price, shares])
  }
  return terms
}
