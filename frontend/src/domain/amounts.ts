import { scaled } from "./strategy"
import { instant } from "./instant"

export const canScale = (value: string) => /^-?\d{1,512}(?:\.\d{1,256})?$/.test(value)

export const signedScale = (value: string) =>
  value.startsWith("-") ? -scaled(value.slice(1)) : scaled(value)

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
  let previous: bigint | undefined
  for (const row of rows) {
    const t = instant(row.at)
    if (
      t === undefined ||
      t > observed ||
      (previous !== undefined && t <= previous) ||
      (row.value != null && !canScale(row.value))
    )
      return
    previous = t
  }
  return signedScale(last) - signedScale(first)
}
