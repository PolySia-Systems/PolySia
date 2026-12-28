// ISO observations retain their fractional second. Date alone discards sub-millisecond changes.
export function instant(stamp: unknown) {
  if (typeof stamp !== "string") return
  const parts = /^(\d{4}-\d\d-\d\d[Tt]\d\d:\d\d:\d\d)(?:\.(\d{1,9}))?([Zz]|[+-]\d\d:\d\d)$/.exec(
    stamp
  )
  if (!parts) return
  // Date.parse normalizes some nonexistent dates. Check the calendar before applying the offset.
  const local = parts[1].toUpperCase()
  const civil = Date.parse(local + "Z")
  if (!Number.isFinite(civil) || new Date(civil).toISOString().slice(0, 19) !== local) return
  const ms = Date.parse(local + parts[3])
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

// Optional on historical receipts. Never compare callback offsets to the device clock.
export function validFillClock({
  fill_callbacks: fills,
  terminal_us: terminal,
}: {
  fill_callbacks?: { first_us: number; last_us: number }
  terminal_us: number
}) {
  return (
    Number.isSafeInteger(terminal) &&
    terminal >= 0 &&
    (!fills ||
      (Number.isSafeInteger(fills.first_us) &&
        Number.isSafeInteger(fills.last_us) &&
        fills.first_us >= 0 &&
        fills.first_us <= fills.last_us &&
        fills.last_us <= terminal))
  )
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
