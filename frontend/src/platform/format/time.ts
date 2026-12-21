function fraction(iso: string) {
  return iso.match(/T\d\d:\d\d:\d\d(\.\d+)/)?.[1]
}
export function observationTime(value: string | number, zone: string, exact = false) {
  const iso = typeof value === "string" ? value : new Date(value).toISOString()
  const parts = new Intl.DateTimeFormat("en-GB", {
    timeZone: zone,
    day: "numeric",
    month: "short",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
    ...(exact ? { second: "2-digit" } : {}),
  }).formatToParts(new Date(iso))
  const precision = fraction(iso) ?? ""
  return (
    parts.map((part) => (part.type === "second" ? part.value + precision : part.value)).join("") +
    " " +
    zone
  )
}

export function providerTime(value: string | null | undefined, zone: string) {
  return value
    ? "Provider timestamp " + observationTime(value, zone, true)
    : "No provider timestamp"
}

export function intervalTime(start: string, end: string, zone: string) {
  const from = observationTime(start, zone, true)
  const until = observationTime(end, zone, true)
  const date = from.split(", ")[0]
  return until.startsWith(date + ", ")
    ? from.slice(0, -zone.length - 1) + "–" + until.slice(date.length + 2)
    : from + " – " + until
}

const clock = new Intl.DateTimeFormat("en-GB", {
  timeZone: "UTC",
  hour: "2-digit",
  minute: "2-digit",
  second: "2-digit",
  hourCycle: "h23",
})
export function utc(value: number | string, style: "full" | "clock" | "iso" = "full") {
  const date = new Date(value)
  if (style === "clock")
    return clock.format(date) + (typeof value === "string" ? (fraction(value) ?? "") : "")
  const iso = date.toISOString()
  if (style === "iso") return iso
  const precision = typeof value === "string" ? fraction(value) : undefined
  return iso
    .replace("T", " ")
    .replace(/\.[0-9]+Z$/, (ms) => (precision ?? ms.replace("Z", "")) + " UTC")
}
