import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible"
import { useEffect, useId, useImperativeHandle, useState, type Ref } from "react"
import { Button } from "@/components/ui/button"
import { InputField } from "@/components/ui/field"
import { ChoiceMenu } from "@/components/controls"
import { MetricValue } from "@/financial/values"
import { utc } from "@/platform/format/time"
import { differenceText, scaled } from "@/domain/amounts"
import type { useAccount } from "../state/use-connections"

type Facts = ReturnType<typeof useAccount>
function Contributions({ facts, asset, shares }: { facts: Facts; asset: string; shares: string }) {
  const past = facts.historyRetained ? undefined : facts.past
  const legs = past?.trades?.filter((leg) => leg.asset === asset) ?? []
  const sums = { manual: 0n, copy: 0n, fees: 0n }
  for (const leg of legs) {
    if (!leg.receipt) continue
    sums[leg.receipt.origin] += scaled(leg.shares)
    sums.fees += scaled(leg.receipt.fee)
  }
  if (!sums.manual && !sums.copy)
    return <p>Origin unknown · No verified PolySia buys in the current signer view.</p>
  const difference = scaled(shares) - sums.manual - sums.copy
  return (
    <div>
      <p>
        Verified gross buys · Manual {differenceText(sums.manual)} shares · Copy{" "}
        {differenceText(sums.copy)} shares · Settled fees {differenceText(sums.fees)} pUSD
      </p>
      <p>
        {!past?.signer_covered
          ? "Partial signer history. Remaining shares unresolved."
          : legs.some((leg) => leg.side === "SELL") || difference < 0n
            ? "Sales or other reductions may have changed these lots. Remaining shares unresolved."
            : differenceText(difference) + " shares above verified buys have unknown origin."}{" "}
        Gross purchases cannot prove ownership of the remaining lots.
      </p>
    </div>
  )
}
const coverage = {
  terminal: "Reached the end of the wallet feed.",
  continuing: "Coverage incomplete. The next refresh continues checking this window.",
  interrupted: "Refresh interrupted. Earlier activity may be missing.",
  ambiguous:
    "Missing, overlapping or conflicting records. Check the retained history at Polymarket.",
  capacity: "The provider limited this window. Check missing records at Polymarket.",
}
const views = {
  activity: "Wallet activity",
  trades: "Signer trades",
  open: "Open positions",
  redeemable: "Redeemable positions",
  closed: "Closed positions",
}

export type Inventory = "open" | "redeemable"
export function Statement({ facts, ref }: { facts: Facts; ref: Ref<(view: Inventory) => void> }) {
  const { cash, held, historyRetained, pageIndex, older, pageFailed, readPage } = facts
  const [view, choose] = useState<keyof typeof views>("activity")
  const feed = view === "trades" ? "trades" : view.toUpperCase()
  const cursor = facts.more?.feed === feed ? facts.more : undefined
  const past = view === "activity" && pageIndex ? older : cursor ? facts.continued : facts.past
  const summary = facts.past?.activity_window
  const total = summary ? Math.ceil(Math.max(summary.records, summary.corrections) / 100) : 0
  const [query, filter] = useState("")
  const [scan, setScan] = useState<{ snapshot: string; first: number; end: number }>()
  const [size, more] = useState(8)
  const id = useId()
  function select(v: keyof typeof views) {
    if (scan) readPage(0)
    setScan(undefined)
    choose(v)
    facts.readMore(undefined)
    more(8)
    filter("")
  }
  useImperativeHandle(ref, () => (v) => {
    select(v)
    document.getElementById(id)?.focus()
  })
  const search = query.trim().toLowerCase()
  function page(index: number) {
    setScan(undefined)
    readPage(index)
    more(8)
  }
  function includes(...fields: (string | null | undefined)[]) {
    return !search || fields.some((value) => value?.toLowerCase().includes(search))
  }
  const positions = view === "open" || view === "closed" || view === "redeemable"
  const section = positions ? (cursor ? facts.continued : held) : past
  const next = section?.next_pages?.find((link) => link.feed === feed)
  const complete = cursor
    ? section?.reached_end
    : view === "trades"
      ? past?.signer_covered
      : view === "redeemable"
        ? held?.redeemable_covered
        : view === "closed"
          ? held?.closed_covered
          : section?.coverage === "complete"
  const results =
    view === "activity"
      ? past?.movements
          ?.filter((m) =>
            includes(
              m.kind,
              m.side,
              m.market,
              m.asset,
              m.transaction,
              m.outcome,
              m.occurred,
              m.condition
            )
          )
          .map((m) => (
            <li key={m.reference}>
              <strong>
                {m.kind} {m.side} · {utc(m.occurred)}
              </strong>
              <p>
                {m.market} {m.outcome}
              </p>
              <p>
                {m.shares !== null && <>{m.shares} shares · </>}
                {m.price !== null && <>{m.price} USDC/share · </>}
                {m.amount_usdc !== null ? m.amount_usdc + " USDC" : "No collateral amount reported"}
              </p>
              <p>
                Transaction <code>{m.transaction}</code>
              </p>
              {m.asset && (
                <p>
                  Asset <code>{m.asset}</code>
                </p>
              )}
            </li>
          ))
      : view === "trades"
        ? past?.trades
            ?.filter((t) =>
              includes(t.side, t.trade, t.order, t.transaction, t.asset, t.state, t.matched)
            )
            .map((t) => (
              <li key={JSON.stringify([t.trade, t.order])}>
                <strong>
                  {t.side} · {t.role} · {t.state}
                </strong>
                {t.receipt ? (
                  <Collapsible>
                    <CollapsibleTrigger>
                      PolySia · {t.receipt.origin === "copy" ? "Copy" : "Manual"} · See receipt
                    </CollapsibleTrigger>
                    <CollapsibleContent>
                      <p>
                        Intent <code>{t.receipt.intent}</code> · Settled fee {t.receipt.fee} pUSD
                      </p>
                      {t.receipt.origin === "copy" ? (
                        <>
                          <p>
                            Strategy {t.receipt.draft} · revision {t.receipt.revision} · run{" "}
                            {t.receipt.run}
                          </p>
                          <p>
                            Leader {t.receipt.leader} · action {t.receipt.occurrence}
                          </p>
                        </>
                      ) : (
                        <p>Manual instruction {t.receipt.instruction}</p>
                      )}
                    </CollapsibleContent>
                  </Collapsible>
                ) : (
                  <p>Origin unknown · No unique settled receipt for this leg.</p>
                )}
                <p>
                  {t.shares} shares at {t.price} pUSD/share ·{" "}
                  {t.fee_rate_bps === null
                    ? "Fee rate unavailable"
                    : "Rate " + t.fee_rate_bps + " bps"}
                </p>
                <p>
                  Order <code>{t.order}</code> · Trade <code>{t.trade}</code>
                </p>
                <p>
                  Matched {utc(t.matched)} · Updated {utc(t.updated)}
                </p>
                <p>
                  Asset <code>{t.asset}</code>
                </p>
                {t.transaction && (
                  <p>
                    Transaction <code>{t.transaction}</code>
                  </p>
                )}
              </li>
            ))
        : section?.positions
            ?.filter(
              (r) =>
                r.state === view.toUpperCase() &&
                includes(r.asset, r.market, r.condition, r.outcome)
            )
            .map((r) => (
              <li key={r.asset}>
                <strong>
                  {r.market || r.condition} · {r.outcome ?? "Unknown outcome"}
                </strong>
                <p>
                  {r.state}
                  {r.archived ? " · Archived" : ""} · {r.shares} shares · Average {r.average} · Mark{" "}
                  {r.mark} USDC/share
                </p>
                <p>
                  Entry cost {r.entry_cost} USDC before fees · Entry fees {r.entry_fees} USDC ·
                  Current value {r.current_value} USDC
                </p>
                <p>
                  Realized {r.realized} USDC · Unrealized {r.unrealized} USDC
                </p>
                {r.state === "OPEN" && (
                  <Contributions facts={facts} asset={r.asset} shares={r.shares} />
                )}
                <p>
                  Asset <code>{r.asset}</code>
                </p>
              </li>
            ))
  // Only walk one bounded window per explicit search. Existing account-page
  // reads own cancellation, expiry, authorization and snapshot validation.
  const searching =
    scan &&
    scan.snapshot === summary?.snapshot &&
    pageIndex > 0 &&
    pageIndex >= scan.first &&
    pageIndex <= scan.end &&
    !pageFailed &&
    !historyRetained
  const walking = !!searching && (!results || (results.length === 0 && pageIndex < scan.end))
  useEffect(() => {
    if (walking && results) readPage(pageIndex + 1)
  }, [walking, results, pageIndex, readPage])
  return (
    <section
      className="grid gap-3 p-4 border-t @min-[56rem]:col-span-2 min-w-0"
      aria-labelledby={id}
    >
      <h2 id={id} tabIndex={-1}>
        Account statement
      </h2>
      {positions && (
        <p>
          Polymarket can exclude inactive markets. Redeemable shares appear separately from open
          shares.
        </p>
      )}
      {facts.returned && (
        <p role="status">Page expired. Access checked again. Showing the first page.</p>
      )}
      {view === "activity" && summary && total > 1 && (
        <div className="flex items-center flex-wrap gap-2">
          <Button variant="outline" disabled={!pageIndex} onClick={() => page(pageIndex - 1)}>
            Newer
          </Button>
          <p>
            Page {pageIndex + 1} of {total} · {summary.records} records · {summary.corrections}{" "}
            corrections
          </p>
          <Button
            variant="outline"
            disabled={pageIndex + 1 >= total}
            onClick={() => page(pageIndex + 1)}
          >
            Older
          </Button>
          {!!pageIndex && (
            <Button variant="ghost" onClick={() => page(0)}>
              Latest activity
            </Button>
          )}
          {pageFailed && (
            <p role="alert">Page unavailable. Return to latest activity and refresh.</p>
          )}
        </div>
      )}
      {held?.portfolio_usdc != null && (
        <p>
          Portfolio · <MetricValue value={held.portfolio_usdc} kind="amount" /> USDC ·{" "}
          {utc(held.observed)}. Cash is shown separately in pUSD.
        </p>
      )}
      {cash?.source && (
        <p>
          Wallet-wide orders as of {utc(cash.observed)}. Check Polymarket for cancellation and
          settlement.
        </p>
      )}
      {cash?.controlled_funds && (
        <section aria-label="Controlled funds" className="grid gap-1">
          <h3>Controlled venue · No real funds</h3>
          <p>
            Available for debits including fees {cash.controlled_funds.available} pUSD · Local
            commitments still to post {cash.controlled_funds.unposted} pUSD · {utc(cash.observed)}
          </p>
          <p>
            Wallet funds only. Each order needs a fresh review of price, fees and remaining limits.
          </p>
          {cash.controlled_funds.uncommitted_shares.map(({ asset, shares }) => (
            <p key={asset}>
              Asset {asset} · {shares} shares after open sells. Sale permission unverified.
            </p>
          ))}
        </section>
      )}
      <div className="flex flex-wrap gap-3 items-end">
        <ChoiceMenu label="Statement section" options={views} value={view} onChange={select} />
        <InputField
          name="statement-filter"
          label="Filter these records"
          autoComplete="off"
          value={query}
          onChange={(e) => {
            if (walking) readPage(0)
            setScan(undefined)
            filter(e.target.value)
            more(8)
          }}
        />
        {view === "activity" &&
          search &&
          summary &&
          total > 1 &&
          (walking ? (
            <Button variant="outline" onClick={() => page(0)}>
              Cancel search
            </Button>
          ) : (
            <Button
              variant="outline"
              disabled={!results || historyRetained || pageFailed || pageIndex + 1 >= total}
              onClick={() => {
                const step = pageIndex + 1
                setScan({
                  snapshot: summary.snapshot,
                  first: results?.length ? step : searching ? scan.first : pageIndex,
                  end: Math.min(pageIndex + 5, total - 1),
                })
                more(8)
                readPage(step)
              }}
            >
              Search older records
            </Button>
          ))}
      </div>
      {view === "activity" && !!search && summary && (
        <p role="status">
          {walking
            ? "Searching older activity, up to five pages…"
            : !results || historyRetained || pageFailed
              ? "Search incomplete. Check the latest activity."
              : results.length
                ? "Matches on page " +
                  (pageIndex + 1) +
                  ". Earlier or later pages may contain more."
                : complete &&
                    pageIndex + 1 === total &&
                    (total === 1 || (searching && scan.first === 0))
                  ? "No matching activity in this complete wallet feed."
                  : "Search incomplete. No match on this page."}{" "}
          Search covers current activity. Review corrections separately.
        </p>
      )}
      {(cursor || next) && (
        <div className="flex flex-wrap gap-2 items-center">
          <p>Page {(cursor?.index ?? 0) + 1} · Filter applies to this page</p>
          {cursor && (
            <Button
              variant="outline"
              onClick={() => {
                facts.readMore(undefined)
                more(8)
              }}
            >
              First page
            </Button>
          )}
          {next && (
            <Button
              variant="outline"
              onClick={() => {
                facts.readMore(next)
                more(8)
              }}
            >
              Next page
            </Button>
          )}
          {cursor && facts.continuationFailed && (
            <p role="alert">Page unavailable. Return to the first page for current records.</p>
          )}
        </div>
      )}
      <div className="text-caption text-muted-foreground grid gap-1">
        <p>
          {view === "trades"
            ? "Polymarket CLOB · Current signer only"
            : "Polymarket Data API · Selected wallet"}{" "}
          {section && "· Read " + utc(section.observed)}
        </p>
        <p>
          Wallet activity and signer trades can describe the same transaction. Do not add them
          together. Origin and actual fees remain unverified without a settled receipt.
        </p>
        {historyRetained && !positions && <p>Refresh failed. Showing the last verified report.</p>}
        {view === "activity" && past?.activity_window && (
          <>
            <p>
              Query cutoff {utc(past.activity_window.through)} ·{" "}
              {coverage[past.activity_window.reason]}
            </p>
            {!!past.activity_window.changes.length && (
              <Collapsible>
                <CollapsibleTrigger>
                  Review wallet corrections ({past.activity_window.changes.length})
                </CollapsibleTrigger>
                <CollapsibleContent className="wrap-anywhere grid gap-2">
                  {past.activity_window.changes.map(({ observed, prior, current }) => (
                    <div key={observed + current.reference}>
                      <p>
                        {utc(observed)} · {current.kind} · {current.transaction}
                      </p>
                      <p>
                        Previously {prior.amount_usdc ?? "unknown"} USDC ·{" "}
                        {prior.shares ?? "unknown"} shares · Price {prior.price ?? "unknown"}
                      </p>
                      <p>
                        Revised to {current.amount_usdc ?? "unknown"} USDC ·{" "}
                        {current.shares ?? "unknown"} shares · Price {current.price ?? "unknown"}
                      </p>
                    </div>
                  ))}
                </CollapsibleContent>
              </Collapsible>
            )}
          </>
        )}
      </div>
      <p role="status">
        {!results
          ? "Waiting for verified records."
          : results.length +
            (view === "activity" && total > 1
              ? " matching records on this page · "
              : " matching records · ") +
            (next
              ? "More pages available"
              : complete
                ? view === "activity" && pageIndex + 1 < total
                  ? "More pages available"
                  : "End of this feed"
                : "Partial coverage. Additional or ambiguous events may be missing.")}
      </p>
      <ul className="divide-y [&>li]:py-3 wrap-anywhere tabular-nums [&_code]:select-all">
        {results?.slice(0, size)}
      </ul>
      {results && results.length > size && (
        <Button variant="outline" onClick={() => more(size + 8)}>
          Show more records
        </Button>
      )}
    </section>
  )
}
