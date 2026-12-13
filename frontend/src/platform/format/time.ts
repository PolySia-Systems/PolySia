export function observationTime(iso: string, zone: string, exact = false) {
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
  const fraction = iso.match(/T\d\d:\d\d:\d\d(\.\d+)/)?.[1] ?? ""
  return (
    parts.map((part) => (part.type === "second" ? part.value + fraction : part.value)).join("") +
    " " +
    zone
  )
}
