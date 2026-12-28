import type { PeriodEvidence } from "@/generated/api/types.gen"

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

export function activityFile(data: PeriodEvidence, format: "json" | "csv") {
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
  for (const t of r.totals)
    append("subtotal", [null, null, null, null, null, t.kind, t.side, t.amount_usdc])
  return new Blob([lines.join("\r\n") + "\r\n"], { type: "text/csv;charset=utf-8" })
}
