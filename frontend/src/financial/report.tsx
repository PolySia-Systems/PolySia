import { Field, FieldLabel } from "@/components/ui/field"
import { Collapsible, CollapsibleTrigger, CollapsibleContent } from "@/components/ui/collapsible"
import { download } from "@/platform/format/download"
import type { Interval } from "@/domain/interval"
import { Component, createRef, useState, type ReactNode } from "react"
import { Input } from "@/components/ui/input"
import { Alert } from "@/components/ui/alert"
import { Button } from "@/components/ui/button"
import { utc } from "@/platform/format/time"

export function ReadInterruption({ since, monitoring }: { since: number; monitoring: boolean }) {
  return (
    <Alert>
      Public read interrupted at {utc(since)}. New entries are held. Existing positions remain
      exposed.
      {monitoring
        ? " The next monitoring poll checks coverage. Missed trades will not be copied."
        : " Monitoring is off. Review coverage before restarting."}
    </Alert>
  )
}

export function OfflineReport() {
  return (
    <p role="status" className="font-medium">
      Offline. Reconnect to verify the latest balances and controls.
    </p>
  )
}

export function ExportReport({
  value,
  label,
  title,
}: {
  value: object | string
  label: string
  title?: string
}) {
  return (
    <Button
      variant="outline"
      type="button"
      onClick={() =>
        download(
          new Blob([typeof value === "string" ? value : JSON.stringify(value)], {
            type: "application/json",
          }),
          "polysia-" + label + ".json"
        )
      }
    >
      {title ?? "Download " + label + " JSON"}
    </Button>
  )
}
export function ExactEvidence({
  value,
  title = "Original evidence",
  children,
  exportAs,
}: {
  value: unknown
  title?: string
  children?: ReactNode
  exportAs?: { label: string; title: string }
}) {
  const [expanded, setExpanded] = useState(false)
  const json = expanded ? JSON.stringify(value, null, 2) : undefined
  return (
    <Collapsible open={expanded} onOpenChange={setExpanded}>
      <CollapsibleTrigger>{title}</CollapsibleTrigger>
      <CollapsibleContent>
        {children}
        {json && (
          <>
            <pre className="text-caption whitespace-pre-wrap wrap-anywhere">{json}</pre>
            {exportAs && <ExportReport value={json} {...exportAs} />}
          </>
        )}
      </CollapsibleContent>
    </Collapsible>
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
        <Field>
          <FieldLabel stacked>
            From
            <Input
              className="@max-[12rem]:px-1"
              name="from"
              type="date"
              min="1970-01-01"
              max="2099-12-31"
              required
            />
          </FieldLabel>
        </Field>
        <Field>
          <FieldLabel stacked>
            Through
            <Input
              className="@max-[12rem]:px-1"
              name="through"
              type="date"
              min="1970-01-01"
              max="2099-12-31"
              required
            />
          </FieldLabel>
        </Field>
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

export function reportCount(value: number, unit: string) {
  return (
    <span>
      {value} {unit}
      {value === 1 ? "" : "s"}
    </span>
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
        {reportCount(value.recorded_observations, "observation")} ·{" "}
        {reportCount(value.gap_declarations, "declared gap")}
      </p>
      {poll ? (
        <>
          <p>
            {reportCount(poll.completed, "completed poll")} ·{" "}
            {reportCount(poll.page_receipts, "page receipt")} · Incomplete pages{" "}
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

type JournalProps = { children: ReactNode; className?: string }
type ReadingPosition = { control: Element; top: number } | null

// A verification notice can change height above either journal. Measure the
// focused control before React commits the notice, then compensate before paint.
export class JournalSection extends Component<JournalProps, unknown, ReadingPosition> {
  private area = createRef<HTMLElement>()
  getSnapshotBeforeUpdate() {
    const control = document.activeElement
    if (!control || !this.area.current?.contains(control)) return null
    const { top, bottom } = control.getBoundingClientRect()
    return top >= 0 && bottom <= innerHeight + 1 ? { control, top } : null
  }
  componentDidUpdate(_props: JournalProps, _state: unknown, position: ReadingPosition) {
    if (!position || position.control !== document.activeElement) return
    const offset = position.control.getBoundingClientRect().top - position.top
    if (Math.abs(offset) >= 1) window.scrollBy({ top: offset, behavior: "instant" })
  }
  render() {
    return <section ref={this.area} {...this.props} />
  }
}

// Follow new decisions until inspection starts. A pinned boundary is a sequence, never a copy of the report.
export function useJournalWindow<T>(
  journal: readonly T[],
  sequence: (row: T, index: number) => number,
  inspectInitially = false
) {
  const newest = journal.length
    ? sequence(journal[journal.length - 1], journal.length - 1)
    : undefined
  const [limit, extend] = useState(12)
  const [boundary, pin] = useState(inspectInitially ? newest : undefined)
  const end =
    boundary === undefined || boundary === newest
      ? journal.length
      : journal.findLastIndex((row, index) => sequence(row, index) === boundary) + 1
  const rows = journal.slice(Math.max(0, end - limit), end).reverse()
  return {
    rows,
    end,
    held: boundary !== undefined,
    resume: () => pin(undefined),
    inspect: () => pin(boundary ?? newest),
    latest: end < journal.length ? () => pin(inspectInitially ? newest : undefined) : undefined,
    earlier:
      end > limit
        ? () => {
            pin(boundary ?? newest)
            extend(limit + 24)
          }
        : undefined,
  }
}

// Only the sequence boundary moves. Authority, risk, exports and the reader stay current.
export function JournalUpdates({
  view,
  automatic,
  through,
  onLatest,
}: {
  view: ReturnType<typeof useJournalWindow>
  automatic: boolean
  through: number | undefined
  onLatest?: () => void
}) {
  if (!automatic || through === undefined)
    return view.latest ? (
      <Button
        variant="outline"
        onClick={() => {
          view.latest?.()
          onLatest?.()
        }}
      >
        Show latest activity
      </Button>
    ) : null
  return (
    <div className="flex flex-wrap gap-2 items-center">
      <Button
        variant="outline"
        onClick={() => {
          if (view.held) {
            view.resume()
            onLatest?.()
          } else view.inspect()
        }}
      >
        {view.held ? "Resume journal updates" : "Pause journal updates"}
      </Button>
      <p className="text-caption text-muted-foreground tabular-nums">
        {view.held && <span className="block">Display paused · This affects the list only</span>}
        Journal · Through {utc(through)}
        <span role="status" className="block min-h-lh font-medium text-foreground">
          {view.latest ? "New activity available." : ""}
        </span>
      </p>
    </div>
  )
}
