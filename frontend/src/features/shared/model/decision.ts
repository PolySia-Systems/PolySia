import type { Posting } from "@/generated/api/types.gen"
import { matchLabel, reservationLabel } from "@/domain/run"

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
