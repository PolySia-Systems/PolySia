import { type ReactNode, useState } from "react"
import { completedDays, signed } from "@/domain/follower"
import { useClosed, matchingTerms, type Result, type Dates } from "../state/use-closed"
import { walletSet } from "@/domain/wallet"
import { MetricValue } from "@/financial/values"
import { Button } from "@/components/ui/button"
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible"
function FollowerDifference({ a, b, dates }: { a: Result; b: Result; dates: Dates }) {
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
  if (
    !matchingTerms(a.report.config, b.report.config) ||
    a.report.period.start_ms !== b.report.period.start_ms ||
    a.report.period.end_exclusive_ms !== b.report.period.end_exclusive_ms ||
    a.report.config.leader === b.report.config.leader
  )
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
function Pair({
  addresses,
  dates,
  action,
}: {
  addresses: string[]
  dates: Dates
  action: ReactNode
}) {
  const left = useClosed(addresses[0], dates)
  const right = useClosed(addresses[1], dates)
  const ids = walletSet(addresses)
  return (
    <section aria-label="Shadow comparison" className="grid gap-2 text-caption wrap-anywhere">
      <strong>Independent Shadow · simulated USD</strong>
      <p>
        {dates.from} through {dates.through} UTC
      </p>
      <FollowerDifference a={left} b={right} dates={dates} />
      <div className="grid gap-2 @min-[40rem]:grid-cols-2">
        {[left, right].map(({ facts, gap, report, retry }, index) => (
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
      </div>
      {action}
    </section>
  )
}

export function FollowerCheck({ addresses, action }: { addresses: string[]; action: ReactNode }) {
  const [dates, check] = useState<Dates>()
  return dates ? (
    <Pair dates={dates} addresses={addresses} action={action} />
  ) : (
    <>
      <Button variant="outline" onClick={() => check(completedDays(Date.now()))}>
        Compare 14 days of Shadow results
      </Button>
      {action}
    </>
  )
}
