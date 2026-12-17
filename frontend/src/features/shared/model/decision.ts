import { exact, unit } from "@/domain/strategy"
import type { Posting, StartReview } from "@/generated/api/types.gen"
import { matchLabel, reservationLabel } from "@/domain/run"

export function allocationNote(members: StartReview["members"], cash: string) {
  const rows = Object.values(members)
  if (!rows.some((m) => m.weight)) return null
  const cents =
    (exact(cash) - rows.reduce((sum, m) => sum + exact(m.allocation_usd), 0n)) / (unit / 100n)
  return (
    "Two leaders · " +
    cents +
    " cents unallocated after rounding. Each share of the budget stays with its leader."
  )
}

export function pairName(members: Record<string, { name: string; revision: number }>) {
  return Object.values(members)
    .map((m) => m.name + " r" + m.revision)
    .join(" + ")
}

export function memberLabel(key: string, members: Record<string, unknown>) {
  const suffix = key.slice(-6)
  return (
    "Member " +
    (Object.keys(members).some((other) => other !== key && other.endsWith(suffix))
      ? key
      : "…" + suffix)
  )
}

export function decisionLabel(row: Posting) {
  switch (row.financial_effect) {
    case "reserve":
      return reservationLabel(row.side)
    case "match":
      return matchLabel(row.result, row.order)
    case "cancel":
      return "Unsent order canceled"
    case "return":
      return "Cash returned"
    case "dispute":
      return "Payout disputed"
    case "resolve":
      return "Resolution recorded"
    case "none":
      return row.kind.replaceAll("_", " ") + " · No money moved"
  }
}
