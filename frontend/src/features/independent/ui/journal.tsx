import { ReadingSection } from "@/components/controls"
import { cashChange, matchLabel, reservationLabel } from "@/domain/run"
import { ToggleGroupItem } from "@/components/ui/toggle-group"
import { Button } from "@/components/ui/button"
import { ExactEvidence, JournalUpdates, useJournalWindow } from "@/financial/report"
import { MetricValue } from "@/financial/values"
import { formatDecimal } from "@/financial/decimal"
import { utc } from "@/platform/format/time"
import { Card } from "@/components/ui/card"
import { useState } from "react"
import { CircleSlash, ArrowDownLeft, CircleCheck, Eye, CircleDot } from "lucide-react"
import type { Entry, Report } from "../state/use-report"

function summary(row: Entry, intents: Map<string, Report["intents"][number]["intent"]>) {
  switch (row.kind) {
    case "skipped":
      return {
        label: "Skipped",
        detail: row.evidence.required_entry_usd ? "Not enough available cash" : row.evidence.reason,
        Icon: CircleSlash,
      }
    case "approved":
      return {
        label: reservationLabel(row.evidence.side),
        detail: formatDecimal(row.evidence.reserve) + " simulated USD",
        Icon: ArrowDownLeft,
      }
    case "matched": {
      const order = intents.get(row.evidence.intent_id)!
      return {
        label: "Order checked",
        detail:
          matchLabel(row.evidence.result, order) +
          " · Cash after trade check " +
          formatDecimal(row.evidence.settled_cash_usd) +
          "\u00a0USD",
        Icon: CircleCheck,
      }
    }
    case "settlement_disputed":
      return {
        label: "Payout disputed",
        detail: "Outcome " + row.evidence.asset + " · Cash held",
        Icon: CircleSlash,
      }
    case "modeled_resolution":
      return {
        label: "Payout recorded",
        detail: formatDecimal(row.evidence.value) + " USD awaiting return",
        Icon: CircleDot,
      }
    case "modeled_capital_return":
      return {
        label: "Cash returned",
        detail: formatDecimal(row.evidence.amount) + " USD",
        Icon: CircleCheck,
      }
    case "gap":
      return {
        label: "Coverage gap",
        detail: row.evidence.reason ?? "Check coverage",
        Icon: CircleSlash,
      }
    case "public_continuity":
      return {
        label: {
          interrupted: "Reading interrupted",
          recovered: "Coverage restored",
          gap: "Continuity lost",
        }[row.evidence.status],
        detail: "Previous cutoff · " + utc(row.evidence.previous_ms),
        Icon: Eye,
      }
    case "public_poll":
      return {
        label: "Public read",
        detail: row.evidence.clipped
          ? "More results were available"
          : row.evidence.count === 1
            ? "1 row received"
            : row.evidence.count + " rows received",
        Icon: Eye,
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
        detail: formatDecimal(row.evidence.budget) + " simulated USD",
        Icon: CircleDot,
      }
    case "subscription_started":
      return {
        label: "Monitoring requested",
        detail: "Waiting for evidence of public reads",
        Icon: CircleDot,
      }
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

function Evidence({
  row,
  report,
  intents,
}: {
  row: Entry
  report: Report
  intents: Map<string, Report["intents"][number]["intent"]>
}) {
  const intent = row.kind === "matched" ? intents.get(row.evidence.intent_id) : undefined
  const source =
    row.kind === "matched"
      ? intent?.source_id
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
        <h2>{short ? "The next buy needed more cash" : summary(row, intents).label}</h2>
      </div>
      {short && (
        <dl className="grid gap-2 tabular-nums">
          <div className="flex flex-wrap justify-between gap-1">
            <dt>Available</dt>
            <dd className="font-semibold">
              <MetricValue kind="amount" value={short.spendable_usd ?? null} /> USD
            </dd>
          </div>
          <div className="flex flex-wrap justify-between gap-1">
            <dt>
              {(report.config.sizing?.mode ?? "fixed") === "fixed"
                ? "Required per buy"
                : "Required for this buy"}
            </dt>
            <dd className="font-semibold">
              <MetricValue kind="amount" value={short.required_entry_usd ?? null} /> USD
            </dd>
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
          Approved for matching. A reservation is separate from a fill. Limit{" "}
          {formatDecimal(row.evidence.limit)} USD · {row.evidence.size} shares.
        </p>
      )}
      {row.kind === "matched" && (
        <div className="grid gap-1">
          {intent && (
            <strong>
              <span className="text-operation">{matchLabel(row.evidence.result, intent)}</span> ·
              Cash change {cashChange(intent.side, row.evidence)} simulated USD
            </strong>
          )}
          {intent && (
            <p>
              {intent.side} · Requested {intent.size} shares · Available at best price{" "}
              {intent.side === "SELL" ? intent.book.bid_size : intent.book.ask_size} shares
            </p>
          )}
          {row.evidence.result.fills.map((fill) => (
            <p key={fill.trade_id}>
              Filled {fill.size} shares at {formatDecimal(fill.price)} USD
            </p>
          ))}
          <p>
            Gross {formatDecimal(row.evidence.gross_usd)} USD · Fee{" "}
            {formatDecimal(row.evidence.fee_usd)} USD · Cash after match{" "}
            {formatDecimal(row.evidence.settled_cash_usd)} USD
          </p>
        </div>
      )}
      {row.kind === "settlement_disputed" && (
        <p>
          {row.evidence.reason} · Restricted return{" "}
          {formatDecimal(row.evidence.restricted_return_usd)} USD
        </p>
      )}
      {row.kind === "modeled_resolution" && (
        <p>
          Outcome {row.evidence.asset} · {formatDecimal(row.evidence.payout)} USD per share. This is
          a receivable until the return is recorded.
        </p>
      )}
      {row.kind === "public_poll" && (
        <p>
          {row.evidence.count} rows received · {row.evidence.duplicates} duplicate deliveries. This
          read does not change cash by itself.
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
              {event.shares} shares at {formatDecimal(event.price)} USD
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
        <ExactEvidence value={{ row, event }} />
        <Button
          variant="ghost"
          className="text-primary mt-2"
          onClick={() => document.getElementById("decision-record-" + row.seq)?.focus()}
        >
          Back to record #{row.seq}
        </Button>
      </div>
    </div>
  )
}

export function Journal({ report }: { report: Report }) {
  const intents = new Map(report.intents.map(({ intent }) => [intent.id, intent]))
  const journal = report.journal
  const view = useJournalWindow(journal, (row) => row.seq, true)
  const { rows, earlier, inspect } = view
  const [selected, select] = useState<number | undefined>(
    () =>
      rows.find((r) => r.kind === "skipped" || r.kind === "approved" || r.kind === "matched")
        ?.seq ?? rows[0]?.seq
  )
  const current = selected === undefined ? rows[0] : rows.find((r) => r.seq === selected)
  if (!journal.length)
    return (
      <p className="py-6">
        No journal entries in this report. This alone cannot confirm complete coverage.
      </p>
    )
  return (
    <ReadingSection className="grid gap-4">
      <div className="flex items-center justify-between flex-wrap gap-2">
        <h2 id="run-journal" tabIndex={-1}>
          Activity & decisions
        </h2>
        <JournalUpdates
          view={view}
          automatic={!("period" in report) && report.state.supervised}
          through={rows[0]?.occurred_ms}
          onLatest={() => select(undefined)}
        />
        <span className="text-caption text-muted-foreground">Newest first · UTC</span>
      </div>
      <div
        className="grid grid-cols-[1.4fr_1fr] @max-[49rem]:grid-cols-1 items-start gap-5"
        onFocusCapture={inspect}
        onPointerDownCapture={inspect}
        onClickCapture={inspect}
      >
        <Card as="ol" className="block divide-y overflow-clip min-w-0">
          {rows.map((r) => {
            const { Icon, label, detail } = summary(r, intents)
            const active = r.seq === current?.seq
            return (
              <li key={r.seq}>
                <ToggleGroupItem
                  variant="journal"
                  id={"decision-record-" + r.seq}
                  pressed={active}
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
                              Math.min(top, window.innerHeight - anchor.offsetHeight - 144)
                            )
                        )
                    })
                  }}
                >
                  <Icon aria-hidden className="mt-0.5 size-5 shrink-0 text-muted-foreground" />
                  <span className="grow grid gap-1">
                    <strong className="font-semibold">{label}</strong>
                    <span className="text-muted-foreground">{detail}</span>
                    <time
                      className="text-caption text-muted-foreground tabular-nums"
                      dateTime={utc(r.occurred_ms, "iso")}
                    >
                      {utc(r.occurred_ms)}
                    </time>
                  </span>
                </ToggleGroupItem>
                {active && (
                  <div className="@min-[49rem]:hidden">
                    <Evidence intents={intents} report={report} row={r} />
                  </div>
                )}
              </li>
            )
          })}
          {earlier && (
            <li>
              <Button variant="ghost" className="text-primary min-h-target px-4" onClick={earlier}>
                Show earlier records
              </Button>
            </li>
          )}
        </Card>
        <Card as="aside" className="min-w-0 @max-[49rem]:hidden self-start sticky top-4">
          {current ? (
            <Evidence key={current.seq} intents={intents} row={current} report={report} />
          ) : (
            <p className="p-4">This record is no longer available.</p>
          )}
        </Card>
      </div>
    </ReadingSection>
  )
}
