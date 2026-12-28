import { type ReactNode, useState } from "react"
import { signed, ratio, completedDays } from "@/domain/follower"
import { type FollowerPair, type Dates } from "../state/use-closed"
import { walletSet } from "@/domain/wallet"
import { MetricValue } from "@/financial/values"
import { utc } from "@/platform/format/time"
import { Button } from "@/components/ui/button"
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible"
import { HistoryChart } from "./plot"
function FollowerDifference({ pair, dates }: { pair: FollowerPair; dates: Dates }) {
  const { left: a, right: b } = pair
  const [previous, remember] = useState("")
  const historical = previous && (
    <p className="text-muted-foreground">Previous comparison only · {previous}</p>
  )
  if (!a.facts || !b.facts)
    return (
      <>
        <p>Difference unavailable. Inspect the missing result below.</p>
        {historical}
      </>
    )
  if (!pair.compatible)
    return (
      <>
        <p>Separate results only. The wallets, terms or dates do not support this comparison.</p>
        {historical}
      </>
    )
  const gross = a.facts.gross - b.facts.gross
  const net = a.facts.net - b.facts.net
  const cost = a.facts.fees - b.facts.fees
  const dated =
    dates.from +
    " to " +
    dates.through +
    " UTC · " +
    (net === 0n
      ? "Tie"
      : (net > 0n ? "A" : "B") + " ahead by " + signed(net < 0n ? -net : net) + " USD") +
    " after fees · A " +
    signed(a.facts.net) +
    " USD · B " +
    signed(b.facts.net) +
    " USD"
  if (previous !== dated) remember(dated)
  const lead = (v: bigint) =>
    v === 0n ? "a tie" : (v > 0n ? "A" : "B") + " led by " + signed(v < 0n ? -v : v) + " USD"
  return (
    <p>
      <strong className="block text-xl @min-[40rem]:text-3xl font-semibold leading-tight tracking-tight tabular-nums">
        After fees, {lead(net)}.
      </strong>{" "}
      Before fees, {lead(gross)}.{" "}
      {cost !== 0n && (
        <>
          {cost > 0n ? "A" : "B"} paid {signed(cost > 0n ? cost : -cost)} USD more in fees.
        </>
      )}{" "}
      These simulations cannot predict a fill.
    </p>
  )
}
function matches(postings: NonNullable<FollowerPair["left"]["days"]>[number]["postings"]) {
  return postings.map((p) => (
    <p key={p.seq}>
      #{p.seq} · {utc(p.at)} · {p.id} · {p.fills} {p.fills === 1 ? "fill" : "fills"} · gross{" "}
      {p.gross} USD · fee {p.fee} USD
    </p>
  ))
}

function Pair({
  pair,
  addresses,
  dates,
  action,
}: {
  pair: FollowerPair
  addresses: string[]
  dates: Dates
  action: ReactNode
}) {
  const { left, right } = pair
  const ids = walletSet(addresses)
  return (
    <section aria-label="Shadow comparison" className="grid gap-2 text-caption wrap-anywhere">
      <strong>Independent Shadow · simulated USD</strong>
      <p>
        {dates.from} through {dates.through} UTC
      </p>
      <FollowerDifference key={addresses.join("/")} pair={pair} dates={dates} />
      <div className="grid gap-2 @min-[40rem]:grid-cols-2">
        {[left, right].map(({ facts, gap, report, retry, days }, index) => (
          <div key={addresses[index]} className="min-w-0">
            <strong>
              {index === 0 ? "A" : "B"} · {ids.short(addresses[index])}
            </strong>
            {facts ? (
              <>
                <p>
                  Net <MetricValue kind="change" value={signed(facts.net)} /> · Before fees{" "}
                  <MetricValue kind="change" value={signed(facts.gross)} /> · Fees{" "}
                  <MetricValue kind="amount" value={signed(facts.fees)} />
                </p>
                <Collapsible>
                  <CollapsibleTrigger>Daily changes and receipt</CollapsibleTrigger>
                  <CollapsibleContent>
                    Run {report.run} · journal through {report.period.journal_through_seq} · budget{" "}
                    {report.config.budget} simulated USD
                    {facts.rate !== undefined && (
                      <p>
                        Return on opening equity {facts.rate}% · flat at both boundaries. No
                        external flows.
                      </p>
                    )}
                    <p>
                      Filled orders {report.period.decision_summary.filled_orders} · Unfilled{" "}
                      {report.period.decision_summary.unfilled_orders} · Skipped{" "}
                      {report.period.decision_summary.skipped.reduce((n, r) => n + r.count, 0)}
                    </p>
                    {report.period.decision_summary.skipped.map((r) => (
                      <p key={r.reason}>
                        {r.count} · {r.reason}
                      </p>
                    ))}
                    {facts.markets && (
                      <>
                        <p>Net by observed market · simulated USD</p>
                        <p>
                          Latest {facts.markets.recent.entries.length} of{" "}
                          {facts.markets.full.entries.length} observed markets by first buy ·{" "}
                          <MetricValue kind="change" value={signed(facts.markets.recent.net)} /> USD
                          · {facts.markets.recent.missed} missed. Later buys cannot move a market
                          forward.
                        </p>
                        {facts.markets.full.entries.map((m) => (
                          <p key={m.condition}>
                            <code>{m.condition}</code> · {m.filled ? signed(m.net) : "Missed"}
                          </p>
                        ))}
                        <p>
                          Win rate{" "}
                          {ratio(
                            BigInt(facts.markets.full.wins) * 100n,
                            BigInt(facts.markets.full.wins + facts.markets.full.losses),
                            1
                          )?.concat("%") ?? "undefined"}{" "}
                          · excludes flats and misses.
                        </p>
                      </>
                    )}
                    {facts.days.map((d) => (
                      <p key={d.date}>
                        {d.date} · <MetricValue kind="change" value={signed(d.net!)} />
                      </p>
                    ))}
                  </CollapsibleContent>
                </Collapsible>
              </>
            ) : (
              <p>
                {gap}{" "}
                {retry && (
                  <Button variant="plain" size="plain" onClick={() => retry()}>
                    Check report again
                  </Button>
                )}
              </p>
            )}
            {!facts && days && report && (
              <Collapsible>
                <CollapsibleTrigger>Daily evidence · {index === 0 ? "A" : "B"}</CollapsibleTrigger>
                <CollapsibleContent>
                  <p>
                    Run {report.run} · journal through {report.period.journal_through_seq}
                  </p>
                  {days.map((d) => (
                    <div key={d.date}>
                      <p>
                        {d.date} ·{" "}
                        {d.net === undefined ? (
                          d.gap
                        ) : (
                          <MetricValue kind="change" value={signed(d.net)} />
                        )}
                      </p>
                      {matches(d.postings)}
                    </div>
                  ))}
                </CollapsibleContent>
              </Collapsible>
            )}
          </div>
        ))}
      </div>
      {action}
      {left.days && right.days && pair.compatible && (
        <Collapsible>
          <CollapsibleTrigger>Compare daily changes</CollapsibleTrigger>
          <CollapsibleContent>
            <>
              <HistoryChart
                key={[
                  left.report.run,
                  left.report.period.journal_through_seq,
                  right.report.run,
                  right.report.period.journal_through_seq,
                ].join("/")}
                kind="Daily copy PnL"
                series={[left.days, right.days].map((days, i) => ({
                  name: ids.short(addresses[i]),
                  points: days.map((d) => ({
                    date: d.date,
                    value: d.net === undefined ? null : signed(d.net),
                    source: d.gap,
                    evidence: d.net !== undefined && (
                      <Collapsible key={d.date}>
                        <CollapsibleTrigger>
                          {"Day evidence · " + (i ? "B" : "A")}
                        </CollapsibleTrigger>
                        <CollapsibleContent>
                          <p>
                            Equity {signed(d.start)} → {signed(d.end)} USD · net inflow{" "}
                            {signed(d.flow)} USD
                          </p>
                          <p>
                            Run {[left.report!, right.report!][i].run} · journal through{" "}
                            {[left.report!, right.report!][i].period.journal_through_seq}
                          </p>
                          <p>
                            {d.postings.length
                              ? "Same-day matches · fees included once."
                              : "No match recorded this day."}
                          </p>
                          {matches(d.postings)}
                        </CollapsibleContent>
                      </Collapsible>
                    ),
                  })),
                }))}
              />
            </>
          </CollapsibleContent>
        </Collapsible>
      )}
    </section>
  )
}

export function FollowerCheck({
  issuedMs,
  addresses,
  action,
  pair,
}: {
  issuedMs: number
  addresses: string[]
  action: ReactNode
  pair: FollowerPair
}) {
  const { dates, check } = pair
  const proposed = completedDays(issuedMs)
  return dates ? (
    <Pair pair={pair} dates={dates} addresses={addresses} action={action} />
  ) : (
    <>
      <section
        className="flex flex-wrap gap-2 justify-between items-center"
        aria-label="Proposed Shadow comparison"
      >
        <div>
          <h3>Proposed Independent Shadow check</h3>
          <p className="text-caption text-muted-foreground">
            Completed server days · {proposed.from} through {proposed.through} UTC
          </p>
        </div>
        <Button variant="outline" onClick={() => check(proposed)}>
          Compare 14 days of Shadow results
        </Button>
      </section>
      {action}
    </>
  )
}
