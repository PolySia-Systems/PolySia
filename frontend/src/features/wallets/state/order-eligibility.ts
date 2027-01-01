import { exact } from "@/domain/amounts"
import type { OrderBook } from "../data/orders"

// Only settled fills can fund a reduction. An entry hold must not
// turn into a general exit permission or bypass an installation halt.
export function orderEligibility(
  book: OrderBook,
  unknown: string | null,
  asset: string,
  opening: string
) {
  const halted = book.restriction === "halted"
  const increasesHeld =
    book.paused ||
    book.restriction === "entries_paused" ||
    !!book.exit_turnover ||
    !!book.exit_coverage?.holds.length
  const waiting = unknown && !book.records.some((r) => r.intent === unknown)
  const unavailable =
    unknown === null ||
    !book.ready ||
    halted ||
    book.stopped ||
    book.receipt_only ||
    !!waiting ||
    book.records.some((r) => !["closed", "withheld"].includes(r.status))
  const selected = asset || book.assets[0]
  const blocked = unavailable || increasesHeld
  const remaining = new Map<string, bigint>()
  for (const row of book.records) {
    const key = row.opening ?? row.intent
    for (const fill of row.fills) {
      if (fill.kind === "settled") {
        const change = exact(fill.quantity) * (row.opening ? -1n : 1n)
        remaining.set(key, (remaining.get(key) ?? 0n) + change)
      }
    }
  }
  const purchases = book.records.filter(
    (row) =>
      (row.mandate === book.mandate || book.lots?.[row.intent]?.mandate === row.mandate) &&
      row.origin === "manual" &&
      row.asset === selected &&
      row.unit === "pUSD" &&
      row.status === "closed" &&
      (remaining.get(row.intent) ?? 0n) > 0n
  )
  const saleAllowed = book.manual_sales && purchases.some((row) => row.intent === opening)

  return {
    selected,
    purchases,
    remaining,
    canIncrease: !blocked,
    canSell: !unavailable && saleAllowed,
  }
}
