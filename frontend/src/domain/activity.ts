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

function effect(t: TradeLeg) {
  if (!t.receipt) return null
  const principal = exact(t.shares) * exact(t.price)
  if (principal % unit) return null
  const delta = (principal / unit) * (t.side === "BUY" ? -1n : 1n) - exact(t.receipt.fee)
  return delta < 0n ? "-" + decimal(-delta) : decimal(delta)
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
  const needle = q.search.trim().toLowerCase()
  const start = BigInt(q.start) * 1000000000n,
    end = BigInt(q.end) * 1000000000n
  const legs = (history.trades ?? [])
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
  return {
    ...data,
    signer_evidence: {
      observed: history.observed,
      complete: history.signer_covered === true,
      coverage: "Authenticated signer read only. Matched in period. Separate from wallet totals.",
      legs,
    },
  }
}

export function activityFile(data: ReturnType<typeof reviewedActivity>, format: "json" | "csv") {
  const { report: r } = data
  const source = "Polymarket wallet activity"
  const scope = {
    version: 1,
    source,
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
    lines.push(headers.map((_, i) => cell(values[i])).join(","))
  }
  append("scope", [])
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
  return new Blob([lines.join("\r\n") + "\r\n"], { type: "text/csv;charset=utf-8" })
}
