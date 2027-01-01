import { useState } from "react"
import { Pair } from "./controls"
// Secondary, read-only detail for contract records. Decisions stay beside their action.
function caption(key: string) {
  return key
    .replaceAll("_", " ")
    .replace(/\b(usd|utc|pnl|id|usdc)\b/g, (s) => (s === "pnl" ? "PnL" : s.toUpperCase()))
    .replace(/^./, (s) => s.toUpperCase())
}
export function Evidence({ value, title = "Evidence" }: { value: unknown; title?: string }) {
  const [open, toggle] = useState(false),
    [count, more] = useState(24)
  if (value === null || value === undefined) return <Pair label={title}>Unavailable</Pair>
  if (typeof value !== "object")
    return (
      <Pair label={title}>
        <bdi>{typeof value === "boolean" ? (value ? "Yes" : "No") : String(value)}</bdi>
      </Pair>
    )
  const list = Array.isArray(value)
  const entries = Object.entries(value).filter(
    ([key]) =>
      ![
        "bearer",
        "installation",
        "lifetime",
        "edit_base",
        "code",
        "secret",
        "cursor",
        "next_cursor",
        "token",
        "signature",
        "request",
        "deadline",
        "validUntil",
        "readDeadline",
        "session",
        "snapshot",
      ].includes(key)
  )
  return (
    <details className="readout" onToggle={(e) => toggle(e.currentTarget.open)}>
      <summary>
        {title}
        {list ? " · " + entries.length : ""}
      </summary>
      {open &&
        entries
          .slice(0, count)
          .map(([key, fact]) => (
            <Evidence
              key={key}
              title={list ? "Record " + (Number(key) + 1) : caption(key)}
              value={fact}
            />
          ))}
      {open && entries.length > count && (
        <button type="button" className="btn" onClick={() => more(count + 24)}>
          Show more
        </button>
      )}
    </details>
  )
}
