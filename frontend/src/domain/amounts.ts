import money from "@/generated/money.json"
import { instant } from "./instant"

// Keep supplied quote and retained minimum precision when checking consistency.
export const unit = 10n ** 18n
export function exact(text: unknown) {
  if (typeof text !== "string" || !/^\d{1,20}(?:\.\d{1,18})?$/.test(text))
    throw new Error("Unverified decimal in sample.")
  const [whole, fraction = ""] = text.split(".")
  return BigInt(whole + fraction.padEnd(18, "0"))
}
export function decimal(amount: bigint, places = 0) {
  const fraction = (amount % unit)
    .toString()
    .padStart(18, "0")
    .replace(/0+$/, "")
    .padEnd(places, "0")
  return String(amount / unit) + (fraction ? "." + fraction : "")
}

// Retain the source scale for public subtotals and partial shared positions.
export const sourceUnit = 10n ** 256n
const unsigned = /^\d{1,512}(?:\.\d{1,256})?$/
export const canScale = (value: unknown): value is string =>
  typeof value === "string" && unsigned.test(value.startsWith("-") ? value.slice(1) : value)
function magnitude(raw: string) {
  const [whole, fraction = ""] = raw.split(".")
  return BigInt(whole + fraction.padEnd(256, "0"))
}
export function scaled(raw: string) {
  if (typeof raw !== "string" || !unsigned.test(raw)) throw new Error("Unverified decimal.")
  return magnitude(raw)
}
export function trySignedScale(value: string | null | undefined) {
  if (!canScale(value)) return
  return value.startsWith("-") ? -magnitude(value.slice(1)) : magnitude(value)
}

export function signedScale(value: string) {
  const n = trySignedScale(value)
  if (n === undefined) throw new Error("Unverified decimal.")
  return n
}

const moneyPattern = new RegExp(money.pattern)
export const moneyGuidance = money.guidance
export function dollars(raw: string) {
  if (typeof raw !== "string" || !moneyPattern.test(raw)) return
  const [whole, fraction = ""] = raw.split(".")
  const digits = fraction.padEnd(money.places, "0")
  const cents = BigInt(whole + digits)
  if (cents >= money.minimum_cents && cents <= money.maximum_cents)
    return { cents, value: whole.replace(/^0+(?=\d)/, "") + "." + digits }
}
export function sameAmount(left: string, right: string) {
  if (left === right) return true
  const value = dollars(left)
  return !!value && value.cents === dollars(right)?.cents
}

export function differenceText(diff: bigint) {
  const text = (diff < 0n ? -diff : diff).toString().padStart(257, "0")
  return (
    (diff < 0n ? "-" : "") + text.slice(0, -256) + "." + text.slice(-256).replace(/0{1,254}$/, "")
  )
}

// A curve is cumulative. Both presentations require its actual endpoints.
export function cumulativeChange(
  rows: { at?: string | null; value?: string | null }[],
  observed: bigint | undefined
) {
  const first = rows[0]?.value,
    last = rows.at(-1)?.value
  if (observed === undefined || rows.length < 2 || !first || !last) return
  const start = trySignedScale(first),
    end = trySignedScale(last)
  if (start === undefined || end === undefined) return
  let previous: bigint | undefined
  for (const [index, row] of rows.entries()) {
    const t = instant(row.at)
    if (
      t === undefined ||
      t > observed ||
      (previous !== undefined && t <= previous) ||
      (index > 0 && index < rows.length - 1 && row.value != null && !canScale(row.value))
    )
      return
    previous = t
  }
  return end - start
}
