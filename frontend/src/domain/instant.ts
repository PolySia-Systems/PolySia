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

// Start before transport and round down. Neither a rerender nor a calendar adjustment
// can extend the grant or the independent 30-second freshness window.
export function displayDeadline(
  started: number,
  verified: bigint,
  expires: bigint,
  observed?: bigint
) {
  if (observed !== undefined && observed > verified) return started
  const fresh = observed === undefined ? expires : observed + 30_000_000_000n
  const remaining = (fresh < expires ? fresh : expires) - verified
  return started + Number((remaining > 0n ? remaining : 0n) / 1_000_000n)
}
