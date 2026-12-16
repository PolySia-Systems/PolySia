import type { Interval } from "@/domain/interval"
import { useState, type ReactNode } from "react"
import { Input } from "@/components/ui/input"
import { Alert } from "@/components/ui/alert"
import { Button } from "@/components/ui/button"
export function OfflineReport() {
  return (
    <p role="status" className="font-medium">
      Offline. Reconnect to verify the latest balances and controls.
    </p>
  )
}

export function ExportReport({ value, label }: { value: object; label: string }) {
  return (
    <Button
      variant="outline"
      type="button"
      onClick={() => {
        const url = URL.createObjectURL(
          new Blob([JSON.stringify(value)], { type: "application/json" })
        )
        const link = document.createElement("a")
        link.href = url
        link.download = "polysia-" + label + ".json"
        link.click()
        setTimeout(() => URL.revokeObjectURL(url), 30000)
      }}
    >
      Download {label} JSON
    </Button>
  )
}
export function ExactEvidence({
  value,
  title = "Original evidence",
}: {
  value: unknown
  title?: string
}) {
  return (
    <details>
      <summary className="min-h-target cursor-pointer py-3 font-medium">{title}</summary>
      <pre className="text-caption whitespace-pre-wrap wrap-anywhere">
        {JSON.stringify(value, null, 2)}
      </pre>
    </details>
  )
}

export type { Interval } from "@/domain/interval"

export function PeriodForm({
  select,
  reset,
  children,
}: {
  select: (dates: Interval) => void
  reset?: () => void
  children?: ReactNode
}) {
  const [problem, warn] = useState("")
  return (
    <form
      className="grid gap-3"
      onSubmit={(e) => {
        e.preventDefault()
        const fields = new FormData(e.currentTarget)
        const from = String(fields.get("from")),
          through = String(fields.get("through"))
        if (from > through)
          return warn("Choose an end date on or after the start. The report has not changed.")
        warn("")
        select({ from, through })
      }}
    >
      <h2>UTC report</h2>
      {problem && <Alert>{problem}</Alert>}
      <div className="flex items-end flex-wrap gap-3 text-sm">
        <label>
          From
          <Input
            className="@max-[12rem]:px-1"
            name="from"
            type="date"
            min="1970-01-01"
            max="2099-12-31"
            required
          />
        </label>
        <label>
          Through
          <Input
            className="@max-[12rem]:px-1"
            name="through"
            type="date"
            min="1970-01-01"
            max="2099-12-31"
            required
          />
        </label>
        <Button variant="outline" type="submit">
          Show period
        </Button>
        {reset && (
          <Button
            variant="outline"
            type="button"
            onClick={() => {
              warn("")
              reset()
            }}
          >
            Lifetime
          </Button>
        )}
      </div>
      {children}
    </form>
  )
}

export function Coverage({
  value,
}: {
  value: {
    recorded_observations: number
    gap_declarations: number
    public_polls: null | {
      completed: number
      page_receipts: number
      incomplete_pages: number | null
      duplicate_deliveries: number | null
      deferred_attempts: number | null
    }
  }
}) {
  const poll = value.public_polls
  return (
    <div className="text-sm grid gap-1">
      <p>
        {value.recorded_observations} observations · {value.gap_declarations} declared gaps
      </p>
      {poll ? (
        <>
          <p>
            {poll.completed} completed polls · {poll.page_receipts} page receipts · Incomplete pages{" "}
            {poll.incomplete_pages ?? "unknown"}
          </p>
          <p>
            Duplicate deliveries {poll.duplicate_deliveries ?? "unknown"} · Deferred attempts{" "}
            {poll.deferred_attempts ?? "unknown"}
          </p>
          <p>
            {!poll.completed
              ? "No completed poll confirms coverage."
              : !value.recorded_observations &&
                  !value.gap_declarations &&
                  poll.page_receipts === poll.completed &&
                  poll.incomplete_pages === 0 &&
                  poll.duplicate_deliveries === 0
                ? "No activity recorded in completed reads."
                : poll.incomplete_pages
                  ? "Some pages had more results. Missing activity is possible. No missed trade is proven."
                  : "These counts cannot establish a missed trade."}
          </p>
        </>
      ) : (
        <p>Recorded evidence only. No public poll coverage.</p>
      )}
    </div>
  )
}
