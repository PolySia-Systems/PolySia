// ISO observations retain their fractional second. Date alone discards sub-millisecond changes.
export function instant(stamp: unknown) {
  if (typeof stamp !== "string") return
  const parts = /^(\d{4}-\d\d-\d\d[Tt]\d\d:\d\d:\d\d)(?:\.(\d{1,9}))?([Zz]|[+-]\d\d:\d\d)$/.exec(
    stamp
  )
  if (!parts) return
  const ms = Date.parse(parts[1] + parts[3])
  if (Number.isFinite(ms)) return BigInt(ms) * 1000000n + BigInt((parts[2] ?? "").padEnd(9, "0"))
}
export function sameTime(left: unknown, right: unknown) {
  const a = instant(left)
  return a !== undefined && a === instant(right)
}

export function validZone(timeZone: string) {
  try {
    new Intl.DateTimeFormat("en", { timeZone })
    return true
  } catch {
    return false
  }
}
