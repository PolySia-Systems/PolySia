import { useState } from "react"
import { completedDays, signed } from "@/domain/follower"
import { useClosed, matchingTerms, type Result, type Dates } from "../state/use-closed"
import { walletSet } from "@/domain/wallet"
import { MetricValue } from "@/financial/values"
import { Button } from "@/components/ui/button"
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible"
export function FollowerDifference({ a, b }: { a: Result; b: Result }) {
  if (!a.facts || !b.facts) return <p>Difference unavailable. Inspect the missing result below.</p>
  if (
    !matchingTerms(a.report.config, b.report.config) ||
    a.report.period.start_ms !== b.report.period.start_ms ||
    a.report.period.end_exclusive_ms !== b.report.period.end_exclusive_ms ||
    a.report.config.leader === b.report.config.leader
  )
    return <p>Separate results only. The wallets, terms or dates do not support this comparison.</p>
  const gross = a.facts.gross - b.facts.gross
  const net = a.facts.net - b.facts.net
  const cost = a.facts.fees - b.facts.fees
  const lead = (v: bigint) =>
    v === 0n ? "a tie" : (v > 0n ? "A" : "B") + " led by " + signed(v < 0n ? -v : v) + " USD"
  return (
    <p>
      <strong>After fees, {lead(net)}.</strong> Before fees, {lead(gross)}.{" "}
      {cost !== 0n && (
        <>
          {cost > 0n ? "A" : "B"} paid {signed(cost > 0n ? cost : -cost)} USD more in fees.
        </>
      )}{" "}
      These simulations cannot predict a fill.
    </p>
  )
}
function Pair({ addresses, dates }: { addresses: string[]; dates: Dates }) {
  const left = useClosed(addresses[0], dates)
  const right = useClosed(addresses[1], dates)
  const ids = walletSet(addresses)
  return (
    <section aria-label="Shadow comparison" className="grid gap-2 text-caption wrap-anywhere">
      <strong>Independent Shadow · simulated USD</strong>
      <p>
        {dates.from} through {dates.through} UTC
      </p>
      <FollowerDifference a={left} b={right} />
      {[left, right].map(({ facts, gap, report, retry }, index) => (
        <div key={addresses[index]}>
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
        </div>
      ))}
    </section>
  )
}

export function FollowerCheck({ addresses }: { addresses: string[] }) {
  const [dates, check] = useState<Dates>()
  return dates ? (
    <Pair dates={dates} addresses={addresses} />
  ) : (
    <Button variant="outline" onClick={() => check(completedDays(Date.now()))}>
      Compare 14 days of Shadow results
    </Button>
  )
}
