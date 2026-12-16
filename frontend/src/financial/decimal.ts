import { decimal, exact } from "@/domain/strategy"
// Preserve the signed decimal and all trailing zeros. Only chart geometry uses Number.
const formatter = new Intl.NumberFormat("en-US")
export function formatDecimal(value: string | null, positive = false) {
  if (value === null) return "—"
  const negative = value.startsWith("-")
  const [whole, fraction] = value.replace(/^-/, "").split(".")
  return (
    (negative ? "−" : positive ? "+" : "") +
    formatter.format(BigInt(whole)) +
    (fraction ? "." + fraction : "")
  )
}

export function chartAmount(value: string | null) {
  const projected = value === null ? null : Number(value)
  return projected !== null && Number.isFinite(projected) ? projected : null
}

export const shortTick = new Intl.NumberFormat("en-US", {
  notation: "compact",
  maximumFractionDigits: 1,
})

// Preserve a nonterminating fraction as a ratio instead of inventing a rounded balance.
export function formatProportion(
  cost: string,
  remaining: string,
  acquired: string,
  currency: string
) {
  const numerator = exact(remaining) * exact(cost)
  const total = exact(acquired)
  if (total <= 0n) throw new Error("Unverified acquisition quantity.")
  return numerator % total === 0n
    ? formatDecimal(decimal(numerator / total, 6)) + " " + currency
    : formatDecimal(cost) + " " + currency + " × " + remaining + " / " + acquired
}
