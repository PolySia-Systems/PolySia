import { exact, decimal, unit } from "./amounts"
import { instant } from "./instant"
import type { PeriodEvidence, AccountSection, TradeLeg } from "@/generated/api/types.gen"

export const civil = (seconds: number) => new Date(seconds * 1000).toISOString().slice(0, 19)
export function seconds(value: string) {
  const ms = Date.parse(value + "Z")
  return Number.isFinite(ms) && civil(ms / 1000) === (value.length === 16 ? value + ":00" : value)
    ? ms / 1000
    : NaN
}

function cell(value: unknown) {
  if (value === null || value === undefined) return '""'
  // Preserve the full decimal and long IDs as text even in automatic spreadsheet import.
  const text = String(value).replace(/\p{Cc}/gu, (c) => JSON.stringify(c).slice(1, -1))
  return '"' + "'" + text.replaceAll('"', '""') + '"'
}

function signed(value: bigint) {
  return value < 0n ? "-" + decimal(-value) : decimal(value)
}
function effect(t: TradeLeg) {
  if (!t.receipt) return null
  const principal = exact(t.shares) * exact(t.price)
  if (principal % unit) return null
  const delta = (principal / unit) * (t.side === "BUY" ? -1n : 1n) - exact(t.receipt.fee)
  return signed(delta)
}

// Count realized results only for an explicitly linked, fully settled round trip.
// Do not cost a mixed lot, prorate a fee or infer an opening from asset and time.
function closedResults(legs: ReturnType<typeof signedLegs>, complete: boolean) {
  if (!complete) return []
  type Lot = {
    execution: string
    asset: string
    opening: string
    buys: bigint
    sales: bigint
    cash: bigint
    fees: bigint
  }
  const lots = new Map<string, Lot>()
  for (const leg of legs) {
    const { receipt: r, settled_cash_pusd: cash } = leg
    if (!r?.execution || cash === null) continue
    const opening = r.opening ?? (leg.side === "BUY" ? r.intent : undefined)
    if (!opening || (leg.side === "BUY" && opening !== r.intent)) continue
    const key = JSON.stringify([r.execution, leg.asset, opening])
    const lot = lots.get(key) ?? {
      execution: r.execution,
      asset: leg.asset,
      opening,
      buys: 0n,
      sales: 0n,
      cash: 0n,
      fees: 0n,
    }
    lot[leg.side === "BUY" ? "buys" : "sales"] += exact(leg.shares)
    lot.cash += cash.startsWith("-") ? -exact(cash.slice(1)) : exact(cash)
    lot.fees += exact(r.fee)
    lots.set(key, lot)
  }
  return [...lots.values()]
    .filter((l) => l.buys > 0n && l.buys === l.sales)
    .map((l) => ({
      execution: l.execution,
      asset: l.asset,
      opening: l.opening,
      shares: decimal(l.buys),
      realized_pusd: signed(l.cash),
      fee_pusd: decimal(l.fees),
    }))
}

function signedLegs(data: PeriodEvidence) {
  const q = data.report.interval
  const needle = q.search.trim().toLowerCase()
  const start = BigInt(q.start) * 1000000000n,
    end = BigInt(q.end) * 1000000000n
  return data.trades
    .filter((t) => {
      const stamp = instant(t.matched)
      return (
        stamp !== undefined &&
        stamp >= start &&
        stamp < end &&
        [t.side, t.trade, t.order, t.transaction, t.asset, t.state, t.matched].some((v) =>
          v?.toLowerCase().includes(needle)
        )
      )
    })
    .map((t) => ({
      ...t,
      attribution: t.receipt?.origin ?? (t.outside ? "outside this writer" : "unknown"),
      settled_cash_pusd: effect(t),
    }))
}

// Keep signer receipts as a separate reconciliation view. A wallet movement
// and a fill can describe the same effect and have no unique one-to-one link.
export function reviewedActivity(data: PeriodEvidence, history: AccountSection) {
  const { interval: q } = data.report
  if (
    history.section !== "history" ||
    history.wallet !== data.wallet ||
    history.session !== data.session ||
    history.lifetime !== data.lifetime ||
    history.revision !== data.revision ||
    history.activity_window?.snapshot !== q.snapshot ||
    history.resumed
  )
    throw Error()
  const legs = signedLegs(data)
  // A verified leg has one settlement posting. Partition by execution environment
  // before adding debit or credit. Never add the fee twice or count the wallet feed.
  const groups = new Map<string, { count: number; cash: bigint; fees: bigint }>()
  let unmatched = 0
  for (const { receipt, settled_cash_pusd: cash } of legs) {
    if (!receipt?.execution || cash === null) {
      unmatched++
      continue
    }
    const group = groups.get(receipt.execution) ?? { count: 0, cash: 0n, fees: 0n }
    group.count++
    group.cash += cash.startsWith("-") ? -exact(cash.slice(1)) : exact(cash)
    group.fees += exact(receipt.fee)
    groups.set(receipt.execution, group)
  }
  return {
    ...data,
    signer_evidence: {
      unmatched,
      closed: closedResults(
        legs,
        data.signer_covered &&
          legs.length === data.trades.length &&
          !q.search.trim() &&
          unmatched === 0 &&
          data.report.complete
      ),
      subtotals: Array.from(groups, ([execution, g]) => ({
        execution,
        records: g.count,
        settled_cash_pusd: signed(g.cash),
        fee_pusd: decimal(g.fees),
      })),
      observed: data.signer_observed,
      complete: data.signer_covered,
      coverage: "Authenticated signer read only. Matched in period. Separate from wallet totals.",
      legs,
    },
  }
}

// Compare the entire reviewed result. A later authorization check can have a new
// timestamp, while coverage, closed lots and every financial term must still agree.
export function sameActivity(
  a: ReturnType<typeof reviewedActivity>,
  b: ReturnType<typeof reviewedActivity>
) {
  const comparable = (data: typeof a) =>
    JSON.stringify({
      ...data,
      verified_at: undefined,
      signer_observed: undefined,
      signer_evidence: { ...data.signer_evidence, observed: undefined },
    })
  for (const key of ["verified_at", "signer_observed"] as const) {
    const latest = instant(a[key])
    const reviewed = instant(b[key])
    if (latest === undefined || reviewed === undefined || latest < reviewed) return false
  }
  return comparable(a) === comparable(b)
}

export function activityFile(data: ReturnType<typeof reviewedActivity>, format: "json" | "csv") {
  const { report: r } = data
  const source = "Polymarket wallet activity"
  const scope = {
    version: r.valuation ? 2 : 1,
    source,
    mode: "provider",
    currency: "USDC",
    time: "UTC seconds, start inclusive and end exclusive",
    origin: "Unverified",
    lifetime: data.lifetime,
    wallet: data.wallet,
    signer: data.signer,
    revision: data.revision,
    verified_at: data.verified_at,
    report: r,
    signer_evidence: data.signer_evidence,
  }
  if (format === "json") return new Blob([JSON.stringify(scope)], { type: "application/json" })
  const { interval: q } = r
  const cashFields = [
    "basis",
    "opening_records",
    "opening_usdc",
    "closing_usdc",
    "change_usdc",
    "external_usdc",
    "income_usdc",
  ] as const
  const valueFields = [
    "basis",
    "opening_records",
    "opening_cash_usdc",
    "closing_cash_usdc",
    "opening_usdc",
    "closing_usdc",
    "external_usdc",
    "income_usdc",
    "unrealized_change_usdc",
    "net_usdc",
  ] as const
  const markFields = [
    "asset",
    "condition",
    "shares",
    "entry_cost_usdc",
    "entry_fees_usdc",
    "opening_price",
    "closing_price",
  ] as const
  const headers = [
    "row",
    "format_version",
    "source",
    "installation",
    "wallet",
    "signer",
    "revision",
    "grant",
    "snapshot",
    "verified_at",
    "observed",
    "cutoff",
    "coverage",
    "from_utc_s",
    "until_utc_s",
    "filter",
    "records",
    "corrections",
    "record_version",
    "current",
    "learned",
    "reference",
    "occurred",
    "kind",
    "side",
    "amount_usdc",
    "shares",
    "price",
    "condition",
    "market",
    "asset",
    "outcome",
    "transaction",
    "origin",
    "trade",
    "order",
    "state",
    "role",
    "updated",
    "execution",
    "intent",
    "opening",
    "leader",
    "draft",
    "strategy_revision",
    "run",
    "instruction",
    "occurrence",
    "fee_pusd",
    "settled_cash_pusd",
    "signer_observed",
    "signer_complete",
    "signer_scope",
    "subtotal_records",
    "signer_unmatched",
    "mode",
    "realized_pusd",
    ...cashFields.map((key) => "cash_ledger_" + key),
    ...(r.valuation ? valueFields.map((key) => "valuation_" + key) : []),
    ...(r.valuation ? markFields.map((key) => "holding_" + key) : []),
  ]
  const meta = [
    scope.version,
    source,
    data.lifetime,
    data.wallet,
    data.signer,
    data.revision,
    q.operation,
    q.snapshot,
    data.verified_at,
    r.observed,
    r.through,
    r.reason,
    q.start,
    q.end,
    q.search,
    r.records,
    r.corrections,
  ]
  const lines = [headers.join(",")]
  function append(type: string, fields: unknown[]) {
    const values = [type, ...meta, ...fields]
    values[headers.indexOf("signer_observed")] = data.signer_evidence.observed
    values[headers.indexOf("signer_complete")] = data.signer_evidence.complete
    values[headers.indexOf("signer_scope")] = data.signer_evidence.coverage
    values[headers.indexOf("signer_unmatched")] = data.signer_evidence.unmatched
    values[headers.indexOf("mode")] = scope.mode
    if (type === "scope" && r.cash)
      for (const key of cashFields) values[headers.indexOf("cash_ledger_" + key)] = r.cash[key]
    if (type === "scope" && r.valuation)
      for (const key of valueFields) values[headers.indexOf("valuation_" + key)] = r.valuation[key]
    lines.push(headers.map((_, i) => cell(values[i])).join(","))
  }
  append("scope", [])
  for (const h of r.valuation?.holdings ?? []) {
    const fields: unknown[] = []
    for (const key of markFields)
      fields[headers.indexOf("holding_" + key) - meta.length - 1] = h[key]
    append("open_holding", fields)
  }
  for (const { version, current, observed, event: e } of r.entries)
    append("activity", [
      version,
      current,
      observed,
      e.reference,
      e.occurred,
      e.kind,
      e.side,
      e.amount_usdc,
      e.shares,
      e.price,
      e.condition,
      e.market,
      e.asset,
      e.outcome,
      e.transaction,
      scope.origin,
    ])
  for (const t of r.totals) {
    const fields: unknown[] = [null, null, null, null, null, t.kind, t.side, t.amount_usdc]
    fields[headers.indexOf("subtotal_records") - meta.length - 1] = t.records
    append("subtotal", fields)
  }
  for (const leg of data.signer_evidence.legs) {
    const r = leg.receipt
    const copy = r?.origin === "copy" ? r : undefined
    append("signer_leg", [
      null,
      null,
      null,
      null,
      leg.matched,
      "trade",
      leg.side,
      null,
      leg.shares,
      leg.price,
      leg.condition,
      null,
      leg.asset,
      null,
      leg.transaction,
      leg.attribution,
      leg.trade,
      leg.order,
      leg.state,
      leg.role,
      leg.updated,
      r?.execution,
      r?.intent,
      r?.opening,
      copy?.leader,
      copy?.draft,
      copy?.revision,
      r?.run,
      r?.origin === "manual" ? r.instruction : null,
      copy?.occurrence,
      r?.fee,
      leg.settled_cash_pusd,
    ])
  }
  for (const lot of data.signer_evidence.closed) {
    const fields: unknown[] = []
    for (const key of [
      "execution",
      "asset",
      "opening",
      "shares",
      "realized_pusd",
      "fee_pusd",
    ] as const)
      fields[headers.indexOf(key) - meta.length - 1] = lot[key]
    append("closed_opening", fields)
  }
  for (const subtotal of data.signer_evidence.subtotals) {
    const fields: unknown[] = []
    for (const column of ["execution", "fee_pusd", "settled_cash_pusd"] as const)
      fields[headers.indexOf(column) - meta.length - 1] = subtotal[column]
    fields[headers.indexOf("subtotal_records") - meta.length - 1] = subtotal.records
    append("settled_subtotal", fields)
  }
  return new Blob([lines.join("\r\n") + "\r\n"], { type: "text/csv;charset=utf-8" })
}
