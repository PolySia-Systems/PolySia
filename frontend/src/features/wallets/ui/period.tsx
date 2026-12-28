import { useLayoutEffect, useRef, useState } from "react"
import { InputField } from "@/components/ui/field"
import { Button } from "@/components/ui/button"
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible"
import { utc } from "@/platform/format/time"
import { download } from "@/platform/format/download"
import { activityFile, civil, sameActivity, seconds } from "@/domain/activity"
import type { useAccount } from "../state/use-connections"

type Read = NonNullable<ReturnType<typeof useAccount>["period"]>
type Evidence = Awaited<ReturnType<Read>>
export function Period({ through, read, search }: { through: string; read: Read; search: string }) {
  const limit = Math.floor(Date.parse(through) / 1000) + 1
  const [start, from] = useState(() => civil(limit - 86400))
  const [end, to] = useState(() => civil(limit))
  const a = seconds(start),
    b = seconds(end)
  const valid =
    Number.isSafeInteger(a) &&
    Number.isSafeInteger(b) &&
    a > 0 &&
    b <= limit &&
    b > a &&
    b - a <= 31 * 86400 &&
    search.length <= 64
  const [review, show] = useState<Evidence>()
  const [message, say] = useState("")
  const [busy, wait] = useState(false)
  const pending = useRef<AbortController | null>(null)
  const scope = JSON.stringify([start, end, search])
  const [last, remember] = useState(scope)
  if (last !== scope) {
    remember(scope)
    show(undefined)
    say("")
    wait(false)
  }
  useLayoutEffect(() => () => pending.current?.abort(), [scope])
  useLayoutEffect(() => {
    if (!review) return
    const timeout = setTimeout(
      () => {
        show(undefined)
        say("The observation expired. Review the same period again.")
      },
      Math.max(0, review.until - performance.now())
    )
    return () => clearTimeout(timeout)
  }, [review])
  async function fetchPeriod(format?: "csv" | "json") {
    if (!valid || busy) return
    const controller = new AbortController()
    pending.current = controller
    const { signal } = controller
    wait(true)
    say("Checking access and activity…")
    try {
      const latest = await read(a, b, search, signal)
      signal.throwIfAborted()
      if (!format) {
        show(latest)
        say("Period checked.")
        return
      }
      if (!review || review.until <= performance.now() || !sameActivity(latest.data, review.data)) {
        show(undefined)
        say("Activity or coverage changed. Review the period again.")
        return
      }
      const file = activityFile(review.data, format)
      signal.throwIfAborted()
      if (Math.min(latest.until, review.until) <= performance.now()) throw Error()
      download(file, "polysia-activity." + format)
      say("Private file prepared. Keep it safe after removing the account.")
    } catch {
      if (!signal.aborted) {
        show(undefined)
        say("No file created. Check access and refresh history, or choose a shorter period.")
      }
    } finally {
      if (!signal.aborted) wait(false)
    }
  }
  const report = review?.data.report
  return (
    <Collapsible
      onOpenChange={(open) => {
        if (!open) {
          pending.current?.abort()
          wait(false)
          show(undefined)
          say("")
        }
      }}
    >
      <CollapsibleTrigger>Review and download an activity period</CollapsibleTrigger>
      <CollapsibleContent className="grid gap-3 text-sm wrap-anywhere">
        <p>
          Wallet activity and separate signer receipts · Displayed in UTC · Up to 31 days and 512
          wallet record versions. Through {utc(through)}.{" "}
          {search ? "Filter applied · " + search : "All activity types."}
        </p>
        <div className="flex flex-wrap gap-2">
          {[1, 7, 30].map((days) => (
            <Button
              variant="outline"
              key={days}
              onClick={() => {
                from(civil(limit - days * 86400))
                to(civil(limit))
              }}
            >
              Last {days} {days === 1 ? "day" : "days"}
            </Button>
          ))}
        </div>
        <div className="grid gap-3 @min-[40rem]:grid-cols-2">
          <InputField
            name="period-start"
            label="From · UTC inclusive"
            type="datetime-local"
            step="1"
            value={start}
            onChange={(e) => from(e.target.value)}
          />
          <InputField
            name="period-end"
            label="Until · UTC exclusive"
            type="datetime-local"
            step="1"
            value={end}
            onChange={(e) => to(e.target.value)}
          />
        </div>
        {!valid && (
          <p role="alert">
            Choose a valid period through the last observation and a filter up to 64 characters.
          </p>
        )}
        <Button variant="outline" disabled={!valid || busy} onClick={() => void fetchPeriod()}>
          Review period
        </Button>
        <p role="status">{message}</p>
        {report && (
          <>
            <h3>
              {report.records} current records · {report.corrections} earlier versions
            </h3>
            <p>
              {report.complete
                ? "Wallet feed reached its end"
                : "Partial coverage · " + report.reason}{" "}
              · Cutoff {utc(report.through)}
            </p>
            <p>
              From {civil(report.interval.start)} inclusive to {civil(report.interval.end)}{" "}
              exclusive · UTC. Superseded amounts are excluded from totals.
            </p>
            <Collapsible>
              <CollapsibleTrigger>Report identity and version</CollapsibleTrigger>
              <CollapsibleContent>
                <p>
                  Installation {review.data.lifetime} · Wallet {review.data.wallet}
                </p>
                <p>
                  Signer {review.data.signer} · Access revision {review.data.revision} · Grant{" "}
                  {report.interval.operation}
                </p>
                <p>
                  Version {report.interval.snapshot} · Checked {utc(review.data.verified_at)}
                </p>
              </CollapsibleContent>
            </Collapsible>
            {report.totals.map((t) => (
              <p className="tabular-nums" key={JSON.stringify([t.kind, t.side])}>
                {t.kind} {t.side} · {t.records} records · Reported amount{" "}
                {t.amount_usdc === null ? "unknown" : t.amount_usdc + " USDC"}
              </p>
            ))}
            {report.valuation ? (
              <section aria-label="Marked period result" className="grid gap-1">
                <h4>Net change after external flows · {report.valuation.net_usdc} USDC</h4>
                <p>
                  Opening {report.valuation.opening_usdc} · Closing {report.valuation.closing_usdc}{" "}
                  · Net deposits less withdrawals {report.valuation.external_usdc} USDC.
                </p>
                <p>
                  Cash {report.valuation.opening_cash_usdc} → {report.valuation.closing_cash_usdc}{" "}
                  USDC · Income {report.valuation.income_usdc} USDC · Unrealized change{" "}
                  {report.valuation.unrealized_change_usdc} USDC · No sales in this period.
                </p>
                <p>
                  Reported USDC activity and unchanged open positions only. Unreported assets and
                  balances are outside this result. Prices use the last second before each UTC
                  boundary. Entry fees were paid before this period.
                </p>
                {report.valuation.holdings.map((h) => (
                  <p key={h.asset} className="wrap-anywhere">
                    Asset {h.asset} · {h.shares} shares · Price {h.opening_price} →{" "}
                    {h.closing_price} USDC · Entry cost {h.entry_cost_usdc} USDC · Fees already paid{" "}
                    {h.entry_fees_usdc} USDC
                  </p>
                ))}
              </section>
            ) : report.cash ? (
              <section aria-label="Reported cash result">
                <h4>Cash income after external flows · {report.cash.income_usdc} USDC</h4>
                <p>
                  Opening {report.cash.opening_usdc} · Closing {report.cash.closing_usdc} · Cash
                  change {report.cash.change_usdc} · Net deposits less withdrawals{" "}
                  {report.cash.external_usdc} USDC.
                </p>
                <p>
                  Reported cash ledger only. Opening includes {report.cash.opening_records} earlier
                  records. No trade or position events in scope. This excludes unreported balances
                  and cannot establish total wallet equity.
                </p>
              </section>
            ) : (
              <p>
                Reported amounts only. Net performance needs complete flows, opening and closing
                values, position basis and verified fees. Keep signer cash separate.
              </p>
            )}
            <h4>Signer fills · {review.data.signer_evidence.legs.length} matching legs</h4>
            <p>
              {review.data.signer_evidence.complete
                ? "Signer feed reached its end"
                : "Partial signer coverage"}{" "}
              · {utc(review.data.signer_evidence.observed)}. Matched in this period. Separate from
              wallet totals. Fees are already included in settled cash.
            </p>
            <p>
              {review.data.signer_evidence.unmatched} legs without verified cash. Excluded from
              these subtotals.
            </p>
            {review.data.signer_evidence.subtotals.map((t) => (
              <p key={t.execution} className="font-medium tabular-nums">
                {t.execution} · {t.records} verified legs · Settled cash {t.settled_cash_pusd} pUSD
                · Fees {t.fee_pusd} pUSD
              </p>
            ))}
            {review.data.signer_evidence.closed.map((lot) => (
              <p key={lot.opening}>
                {lot.execution} · Realized {lot.realized_pusd} pUSD after {lot.fee_pusd} fees ·
                Fully closed {lot.shares} shares of {lot.asset} · Opening {lot.opening}. Included in
                signer cash.
              </p>
            ))}
            {!report.valuation && (
              <p>
                Unrealized result requires comparable position marks. See individual positions for
                the latest provider values.
              </p>
            )}
            <Collapsible>
              <CollapsibleTrigger>Download reviewed period</CollapsibleTrigger>
              <CollapsibleContent className="grid gap-2">
                <div
                  role="group"
                  aria-label="Period download format"
                  className="flex gap-2 flex-wrap"
                >
                  <Button disabled={busy} onClick={() => void fetchPeriod("json")}>
                    Download period JSON
                  </Button>
                  <Button variant="outline" disabled={busy} onClick={() => void fetchPeriod("csv")}>
                    Download period CSV
                  </Button>
                </div>
                <p>
                  CSV uses a text prefix for spreadsheet import. JSON preserves exact source values.
                  Each download rechecks the reviewed evidence.
                </p>
              </CollapsibleContent>
            </Collapsible>
            <ol>
              {review.data.signer_evidence.legs.map((t) => (
                <li key={JSON.stringify([t.order, t.trade])} className="border-t py-2">
                  <strong>
                    {t.attribution} · {t.state} · {t.side} {t.shares} at {t.price} pUSD
                  </strong>
                  <p>
                    Matched {utc(t.matched)} · Updated {utc(t.updated)} · Asset <bdi>{t.asset}</bdi>{" "}
                    · Order <bdi>{t.order}</bdi> · Trade <bdi>{t.trade}</bdi>
                  </p>
                  <p>
                    Settled cash{" "}
                    {t.settled_cash_pusd === null ? "unknown" : t.settled_cash_pusd + " pUSD"} · Fee{" "}
                    {t.receipt ? t.receipt.fee + " pUSD" : "unknown"}
                  </p>
                  {t.receipt && (
                    <p>
                      {t.receipt.execution} · Intent {t.receipt.intent} ·{" "}
                      {t.receipt.origin === "copy" ? (
                        <>
                          Leader {t.receipt.leader} · Strategy {t.receipt.draft} r
                          {t.receipt.revision} · Run {t.receipt.run}
                        </>
                      ) : (
                        <>Manual instruction {t.receipt.instruction}</>
                      )}
                    </p>
                  )}
                </li>
              ))}
            </ol>
            <ol className="grid gap-2">
              {report.entries.map(({ version, current, observed, event: e }) => (
                <li className="border-t py-2" key={e.reference + "/" + version}>
                  <strong>
                    {current ? "Current" : "Superseded"} · v{version} · {e.kind} {e.side}
                  </strong>
                  <p>
                    {utc(e.occurred)} · Learned {utc(observed)}
                  </p>
                  <p>
                    {e.market} {e.outcome} ·{" "}
                    {e.amount_usdc === null ? "Amount unknown" : e.amount_usdc + " USDC"} ·{" "}
                    {e.shares ?? "Unknown"} shares
                  </p>
                  <p>
                    Transaction <bdi>{e.transaction}</bdi>
                  </p>
                </li>
              ))}
            </ol>
          </>
        )}
      </CollapsibleContent>
    </Collapsible>
  )
}
