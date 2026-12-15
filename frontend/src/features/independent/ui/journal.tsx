import { useState } from "react"
import { CircleSlash, ArrowDownLeft, CircleCheck, Eye, CircleDot } from "lucide-react"
import type { Entry, Report } from "../state/use-report"

export function utc(ms: number) {
  return new Date(ms).toISOString().replace("T", " ").replace("Z", " UTC")
}
function summary(row: Entry) {
  switch (row.kind) {
    case "skipped":
      return {
        label: "Skipped",
        detail: row.evidence.required_entry_usd ? "Not enough available cash" : row.evidence.reason,
        Icon: CircleSlash,
      }
    case "approved":
      return {
        label: row.evidence.side === "BUY" ? "Cash reserved" : "Sale approved",
        detail: row.evidence.reserve + " simulated USD",
        Icon: ArrowDownLeft,
      }
    case "matched":
      return {
        label: "Order checked",
        detail: row.evidence.result.status + " · " + row.evidence.settled_cash_usd + " USD cash",
        Icon: CircleCheck,
      }
    case "observed":
      return {
        label: "Activity seen",
        detail: row.evidence.action + " · Outcome " + row.evidence.asset,
        Icon: Eye,
      }
    case "activated":
      return {
        label: "Simulation created",
        detail: row.evidence.budget + " simulated USD",
        Icon: CircleDot,
      }
    case "subscription_started":
      return { label: "Monitoring enabled", detail: "Public reading requested", Icon: CircleDot }
    case "subscription_stopped":
      return { label: "Monitoring stopped", detail: "Entries paused", Icon: CircleDot }
    case "pause":
      return { label: "Entries paused", detail: "Existing exposure remains", Icon: CircleDot }
    case "resume":
      return { label: "Entries resumed", detail: "New observation window", Icon: CircleDot }
    default:
      return { label: row.kind.replaceAll("_", " "), detail: "View record", Icon: CircleDot }
  }
}

function Evidence({ row, report }: { row: Entry; report: Report }) {
  const source =
    row.kind === "matched"
      ? report.intents.find((i) => i.intent.id === row.evidence.intent_id)?.intent.source_id
      : row.kind === "skipped" || row.kind === "approved" || row.kind === "observed"
        ? row.evidence.source_id
        : undefined
  const event = source ? report.observations.find((o) => o.event.id === source)?.event : undefined
  const short =
    row.kind === "skipped" && row.evidence.required_entry_usd && row.evidence.spendable_usd
      ? row.evidence
      : null
  return (
    <div className="grid gap-4 text-sm p-5 @max-[36rem]:p-4 wrap-anywhere">
      <div>
        <p className="text-caption font-medium text-primary mb-1">At decision · #{row.seq}</p>
        <h2>{short ? "The next buy needed more cash" : summary(row).label}</h2>
      </div>
      {short && (
        <dl className="grid gap-2 tabular-nums">
          <div className="flex flex-wrap justify-between gap-1">
            <dt>Available</dt>
            <dd className="font-semibold">{short.spendable_usd} USD</dd>
          </div>
          <div className="flex flex-wrap justify-between gap-1">
            <dt>Required per buy</dt>
            <dd className="font-semibold">{short.required_entry_usd} USD</dd>
          </div>
        </dl>
      )}
      {row.kind === "skipped" && (
        <div className="border-s-2 border-primary ps-3">
          <p>
            {short
              ? "Each entry must fit in full. The simulation skipped this buy instead of reducing its size."
              : row.evidence.reason}
          </p>
          <p className="mt-2 font-semibold">No order or cash movement from this skip.</p>
        </div>
      )}
      {row.kind === "approved" && (
        <p>
          Approved for matching. A reservation is separate from a fill. Limit {row.evidence.limit}{" "}
          USD · {row.evidence.size} shares.
        </p>
      )}
      {row.kind === "matched" && (
        <p>
          {row.evidence.result.status} · Gross {row.evidence.gross_usd} USD · Fee{" "}
          {row.evidence.fee_usd} USD · Cash after match {row.evidence.settled_cash_usd} USD
        </p>
      )}
      {event ? (
        <div className="grid gap-1 border-t pt-3">
          <h3>Trader activity</h3>
          <p>
            {event.side} · Outcome {event.asset}
          </p>
          {"price" in event && event.price && (
            <p>
              {event.shares} shares at {event.price} USD
            </p>
          )}
          <p className="text-caption text-muted-foreground">
            Source · {utc(event.source_ms)}
            <br />
            Received · {utc(event.received_ms)}
          </p>
        </div>
      ) : source || row.kind === "matched" || row.kind === "approved" || row.kind === "skipped" ? (
        <p>
          Original observation unavailable in this report. Inspect lifetime evidence for wider
          context.
        </p>
      ) : null}
      <div className="text-caption text-muted-foreground">
        Recorded · {utc(row.occurred_ms)}
        <details>
          <summary className="py-3 min-h-target cursor-pointer">Original evidence</summary>
          <pre className="whitespace-pre-wrap wrap-anywhere">
            {JSON.stringify({ row, event }, null, 2)}
          </pre>
        </details>
      </div>
    </div>
  )
}

export function Journal({ report }: { report: Report }) {
  const rows = report.journal.toReversed()
  const [selected, select] = useState<number | undefined>(
    () =>
      rows.find((r) => r.kind === "skipped" || r.kind === "approved" || r.kind === "matched")
        ?.seq ?? rows[0]?.seq
  )
  const current = rows.find((r) => r.seq === selected)
  const [count, show] = useState(12)
  const [latest, mark] = useState(rows[0]?.seq)
  if (!rows.length)
    return (
      <p className="py-6">
        No journal entries in this report. This alone cannot confirm complete coverage.
      </p>
    )
  return (
    <section className="grid gap-4">
      <div className="flex items-center justify-between flex-wrap gap-2">
        <h2>Activity & decisions</h2>
        {rows[0].seq !== latest && (
          <button
            className="text-primary min-h-target"
            onClick={() => {
              mark(rows[0].seq)
              select(rows[0].seq)
            }}
          >
            Show latest activity
          </button>
        )}
        <span className="text-caption text-muted-foreground">Newest first · UTC</span>
      </div>
      <div className="grid grid-cols-[1.4fr_1fr] @max-[49rem]:grid-cols-1 items-start gap-5">
        <ol className="bg-surface rounded-panel border divide-y overflow-clip min-w-0">
          {rows
            .slice(0, Math.max(count, rows.findIndex((r) => r.seq === selected) + 1))
            .map((r) => {
              const { Icon, label, detail } = summary(r)
              const active = r.seq === selected
              return (
                <li key={r.seq}>
                  <button
                    className="text-start flex items-start gap-3 p-4 w-full hover:bg-muted aria-pressed:bg-picked aria-pressed:shadow-current focus-visible:-outline-offset-3 text-sm wrap-anywhere"
                    aria-pressed={active}
                    onClick={(e) => {
                      const anchor = e.currentTarget
                      const top = anchor.getBoundingClientRect().top
                      select(r.seq)
                      requestAnimationFrame(() => {
                        if (anchor.isConnected)
                          window.scrollBy(
                            0,
                            anchor.getBoundingClientRect().top -
                              Math.max(
                                8,
                                Math.min(top, window.innerHeight - anchor.offsetHeight - 8)
                              )
                          )
                      })
                    }}
                  >
                    <Icon aria-hidden className="mt-0.5 size-5 shrink-0 text-muted-foreground" />
                    <span className="grow grid gap-1">
                      <strong className="font-semibold">{label}</strong>
                      <span className="text-muted-foreground">{detail}</span>
                    </span>
                    <span className="text-caption text-muted-foreground tabular-nums">
                      {utc(r.occurred_ms).slice(11, 19)}
                    </span>
                  </button>
                  {active && (
                    <div className="@min-[49rem]:hidden">
                      <Evidence report={report} row={r} />
                    </div>
                  )}
                </li>
              )
            })}
          {rows.length > count && (
            <li>
              <button className="text-primary min-h-target px-4" onClick={() => show(count + 24)}>
                Show earlier records
              </button>
            </li>
          )}
        </ol>
        <aside className="bg-surface rounded-panel border min-w-0 @max-[49rem]:hidden sticky top-4">
          {current ? (
            <Evidence row={current} report={report} />
          ) : (
            <p className="p-4">This record is no longer available.</p>
          )}
        </aside>
      </div>
    </section>
  )
}
