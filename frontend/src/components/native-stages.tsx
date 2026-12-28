type NativeElapsed = {
  checks_us: number
  accepted_us: number | null
  fill_callbacks?: { first_us: number; last_us: number }
  terminal_us: number
}

export function NativeStages({ timing }: { timing: NativeElapsed }) {
  return (
    <div className="grid gap-1">
      <h4>Native execution · One monotonic clock</h4>
      {[
        ["Final checks to handoff", timing.checks_us],
        ["Handoff to acceptance", timing.accepted_us],
        ["Handoff to first fill callback", timing.fill_callbacks?.first_us],
        ["Handoff to last fill callback", timing.fill_callbacks?.last_us],
        ["Handoff to terminal update", timing.terminal_us],
      ].map(([label, elapsed]) => (
        <div key={String(label)}>
          <p>
            {label} · {typeof elapsed === "number" ? elapsed + " µs" : "unknown"}
          </p>
          {typeof elapsed === "number" && (
            <meter
              aria-label={String(label) + " in microseconds"}
              max={Math.max(1, timing.checks_us, timing.terminal_us)}
              value={elapsed}
            />
          )}
        </div>
      ))}
      <p>
        All callback times start at handoff and overlap. A native fill still requires independent
        settlement.
      </p>
    </div>
  )
}
