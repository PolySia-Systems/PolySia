import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible"
import { useEffect, useImperativeHandle, useState, useLayoutEffect, useRef, type Ref } from "react"
import { Button } from "@/components/ui/button"
import { InputField } from "@/components/ui/field"
import { ChoiceMenu } from "@/components/controls"
import { MetricValue } from "@/financial/values"
import { utc } from "@/platform/format/time"
import { buyCeiling } from "@/domain/capacity"
import { Period, usePeriodDates } from "./period"
import type { AccountArea } from "./permission-layout"
import { download } from "@/platform/format/download"
import { differenceText, scaled } from "@/domain/amounts"
import type { useAccount } from "../state/use-connections"

type Facts = ReturnType<typeof useAccount>
function contributions(facts: Facts, asset: string, shares: string) {
  const past = facts.historyRetained ? undefined : facts.past
  const legs = past?.trades?.filter((leg) => leg.asset === asset) ?? []
  const sums = { manual: 0n, copy: 0n, outside: 0n, unknown: 0n, fees: 0n, sold: 0n }
  const reductions = { manual: 0n, copy: 0n }
  for (const leg of legs) {
    if (!leg.receipt) {
      if (leg.side === "BUY" && leg.state === "CONFIRMED" && leg.transaction)
        sums[leg.outside ? "outside" : "unknown"] += scaled(leg.shares)
      continue
    }
    if (leg.side === "BUY") sums[leg.receipt.origin] += scaled(leg.shares)
    else {
      sums.sold += scaled(leg.shares)
      reductions[leg.receipt.origin] += scaled(leg.shares)
    }
    sums.fees += scaled(leg.receipt.fee)
  }
  if (!sums.manual && !sums.copy && !sums.sold && !sums.outside && !sums.unknown) return null
  const difference = scaled(shares) - sums.manual - sums.copy - sums.outside
  const sold = legs.filter((l) => l.side === "SELL")
  const linked =
    past?.signer_covered &&
    facts.held?.coverage === "complete" &&
    legs.every((l) => l.state === "CONFIRMED" && l.transaction) &&
    new Set(legs.flatMap((l) => (l.receipt ? [l.receipt.execution] : []))).size <= 1 &&
    difference + sums.sold === sums.unknown &&
    sold.every((leg) => {
      const link = leg.receipt
      if (!link?.opening || !link.run) return false
      const group = legs.filter((l) => l.receipt?.opening === link.opening)
      return (
        group.some((l) => l.side === "BUY" && l.receipt?.intent === link.opening) &&
        group.every(
          (l) =>
            !!l.receipt &&
            l.receipt.run === link.run &&
            (link.origin === "manual"
              ? l.receipt.origin === "manual"
              : l.receipt.origin === "copy" &&
                l.receipt.draft === link.draft &&
                l.receipt.revision === link.revision &&
                l.receipt.leader === link.leader)
        ) &&
        group.reduce((sum, l) => sum + (l.side === "BUY" ? 1n : -1n) * scaled(l.shares), 0n) >= 0n
      )
    })
  return {
    manualBuys: differenceText(sums.manual),
    copyBuys: differenceText(sums.copy),
    outsideBuys: differenceText(sums.outside),
    feesPusd: differenceText(sums.fees),
    sales: differenceText(sums.sold),
    remaining: linked
      ? {
          manual: differenceText(sums.manual - reductions.manual),
          copy: differenceText(sums.copy - reductions.copy),
          outside: differenceText(sums.outside),
          unknown: differenceText(sums.unknown),
        }
      : null,
    signerObserved: past?.observed,
    unresolved: linked
      ? null
      : !past?.signer_covered
        ? "Partial signer history. Remaining shares unresolved."
        : sold.length || difference < 0n
          ? "Sales or other reductions may have changed these lots. Remaining shares unresolved."
          : differenceText(difference) + " shares above verified buys have unknown origin.",
  }
}
function Contributions({ summary }: { summary: ReturnType<typeof contributions> }) {
  if (!summary) return <p>Origin unknown · No verified PolySia buys in the current signer view.</p>
  return (
    <div>
      <p>
        Verified gross buys · Manual {summary.manualBuys} shares · Copy {summary.copyBuys} shares ·
        Outside this writer {summary.outsideBuys} shares · Settled PolySia fees {summary.feesPusd}{" "}
        pUSD
        {scaled(summary.sales) > 0n && <> · Verified sales {summary.sales} shares</>}
      </p>
      {summary.remaining ? (
        <p>
          Reconciled receipts · Manual {summary.remaining.manual} shares · Copy{" "}
          {summary.remaining.copy} shares remaining · Outside this writer{" "}
          {summary.remaining.outside} · Unknown {summary.remaining.unknown}
        </p>
      ) : (
        <p>{summary.unresolved} Gross purchases cannot prove ownership of the remaining lots.</p>
      )}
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

type PositionView = "open" | "redeemable" | "closed"
export type Inventory = PositionView | "activity"
export function useStatementSelection(through?: string) {
  const [{ position, history }, setSelection] = useState<{
    position: PositionView
    history?: "activity" | "trades"
  }>({ position: "open", history: "activity" })
  function choose(view: keyof typeof views) {
    setSelection(
      view === "activity" || view === "trades" ? { position, history: view } : { position: view }
    )
  }
  return { view: history ?? position, position, choose, editor: usePeriodDates(through) }
}
export function Statement({
  selection,
  facts,
  ref,
  area,
  navigate,
  label,
  headingId: id,
}: {
  selection: ReturnType<typeof useStatementSelection>
  facts: Facts
  ref: Ref<(view: Inventory) => void>
  area: AccountArea
  navigate: (area: AccountArea) => void
  label: string
  headingId: string
}) {
  const listing = area === "activity" || area === "positions"
  const { cash, held, historyRetained, pageIndex, older, pageFailed, readPage } = facts
  const { view, choose, editor } = selection
  const feed = view === "trades" ? "trades" : view.toUpperCase()
  const cursor = facts.more?.feed === feed ? facts.more : undefined
  const past = view === "activity" && pageIndex ? older : cursor ? facts.continued : facts.past
  const summary = facts.past?.activity_window
  const total = summary ? Math.ceil(Math.max(summary.records, summary.corrections) / 100) : 0
  const [queries, changeQuery] = useState<Partial<Record<keyof typeof views, string>>>({})
  const query = queries[view] ?? ""
  const filter = (value: string) => changeQuery({ ...queries, [view]: value })
  const [scan, setScan] = useState<{ snapshot: string; first: number; end: number }>()
  const [size, more] = useState(8)
  function select(v: keyof typeof views) {
    navigate(v === "activity" || v === "trades" ? "activity" : "positions")
    if (v === view) return
    if (scan) readPage(0)
    setScan(undefined)
    choose(v)
    facts.readMore(undefined)
    more(8)
  }
  useImperativeHandle(ref, () => (v) => {
    if (v === "activity" && view === "trades") return
    select(v)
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
  const activity =
    listing && view === "activity"
      ? past?.movements?.filter((m) =>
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
      : undefined
  const trades =
    listing && view === "trades"
      ? past?.trades?.filter((t) =>
          includes(t.side, t.trade, t.order, t.transaction, t.asset, t.state, t.matched)
        )
      : undefined
  const inventory =
    listing && positions
      ? section?.positions
          ?.filter(
            (r) =>
              r.state === view.toUpperCase() && includes(r.asset, r.market, r.condition, r.outcome)
          )
          .map((r) => ({
            ...r,
            ...(r.state === "OPEN"
              ? { contributions: contributions(facts, r.asset, r.shares) }
              : {}),
          }))
      : undefined
  const missingPositions = positions && !cursor && !held && !facts.reading
  const missingHistory =
    !positions && !cursor && (!facts.past || historyRetained) && !facts.checking
  const results = !listing
    ? undefined
    : view === "activity"
      ? activity?.map((m) => (
          <li key={m.reference} className="grid gap-1">
            <div className="flex flex-wrap justify-between items-baseline gap-x-4 gap-y-1">
              <p>
                <strong>
                  {m.kind} {m.side}
                </strong>{" "}
                <span className="text-muted-foreground">· {utc(m.occurred)}</span>
              </p>
              {m.amount_usdc !== null ? (
                <strong className="text-base">
                  <MetricValue kind="amount" value={m.amount_usdc} /> USDC
                </strong>
              ) : (
                <span>No collateral amount reported</span>
              )}
            </div>
            {(m.market || m.outcome || m.shares !== null || m.price !== null) && (
              <p className="flex flex-wrap gap-x-4">
                {(m.market || m.outcome) && (
                  <span>
                    {m.market} {m.outcome}
                  </span>
                )}
                {m.shares !== null && <span>{m.shares} shares</span>}
                {m.price !== null && <span>{m.price} USDC/share</span>}
              </p>
            )}
            <div className="text-muted-foreground">
              <p>
                Transaction <code>{m.transaction}</code>
              </p>
              {m.asset && (
                <p>
                  Asset <code>{m.asset}</code>
                </p>
              )}
            </div>
          </li>
        ))
      : view === "trades"
        ? trades?.map((t) => (
            <li key={JSON.stringify([t.trade, t.order])} className="grid gap-1">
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
                      {t.receipt.execution === "live" ? "Live" : "Isolated"} · Intent{" "}
                      <code>{t.receipt.intent}</code> · Settled fee {t.receipt.fee} pUSD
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
                      <p>
                        Manual instruction {t.receipt.instruction}
                        {t.receipt.opening && (
                          <>
                            {" "}
                            · Opening {t.receipt.opening} · Run {t.receipt.run}
                          </>
                        )}
                      </p>
                    )}
                  </CollapsibleContent>
                </Collapsible>
              ) : t.outside ? (
                <p>Outside this writer · Verified resting maker order. Platform and fee unknown.</p>
              ) : (
                <p>
                  Origin unknown · No unique settled receipt or verified resting order for this leg.
                </p>
              )}
              <p>
                {t.shares} shares at {t.price} pUSD/share ·{" "}
                {t.fee_rate_bps === null
                  ? "Fee rate unavailable"
                  : "Rate " + t.fee_rate_bps + " bps"}
              </p>
              <p className="text-muted-foreground">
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
        : inventory?.map((r) => (
            <li key={r.asset} className="grid gap-1">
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
              <p className="flex flex-wrap gap-x-4 font-medium">
                <span>
                  Realized <MetricValue kind="change" value={r.realized} /> USDC
                </span>
                <span>
                  Unrealized <MetricValue kind="change" value={r.unrealized} /> USDC
                </span>
              </p>
              {r.state === "OPEN" && <Contributions summary={r.contributions ?? null} />}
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
  const walking =
    listing && !!searching && (!results || (results.length === 0 && pageIndex < scan.end))
  useEffect(() => {
    if (walking && results) readPage(pageIndex + 1)
  }, [walking, results, pageIndex, readPage])
  const transfer = useRef<AbortController | null>(null)
  const exportable = !!facts.verifyPage && !historyRetained && !walking && !!results
  const scope = [
    section,
    cash,
    view,
    search,
    cursor,
    pageIndex,
    facts.past,
    facts.grant,
    exportable,
  ]
  const [progress, setProgress] = useState<{
    scope: typeof scope
    pending: boolean
    message: string
  }>()
  const notice = progress?.scope.every((value, i) => value === scope[i]) ? progress : undefined
  if (progress && !notice) setProgress(undefined)
  useLayoutEffect(
    () => () => {
      transfer.current?.abort()
      transfer.current = null
    },
    [section, cash, view, search, cursor, pageIndex, facts.past, facts.grant, exportable]
  )
  async function exportPage() {
    if (!section || !exportable || !facts.verifyPage || transfer.current) return
    const controller = new AbortController()
    transfer.current = controller
    const { signal } = controller
    setProgress({ scope, pending: true, message: "Checking this page and account access…" })
    try {
      const report = {
        version: 3,
        mode: "provider",
        wallet: section.wallet,
        installation: section.lifetime,
        revision: section.revision,
        signer: facts.signer,
        grant: facts.grant,
        filter: search,
        source:
          view === "trades" ? "Polymarket CLOB · current signer" : "Polymarket Data API · wallet",
        view,
        observed: section.observed,
        verifiedAt: section.verified_at,
        retained: !positions && historyRetained,
        page: view === "activity" ? pageIndex + 1 : (cursor?.index ?? 0) + 1,
        scope: "Matching rows on this page only",
        filtered: !!search,
        reachedEnd: !!complete && !next && (view !== "activity" || pageIndex + 1 >= total),
        ...(view === "activity" && past?.activity_window
          ? {
              coverage: past.activity_window.reason,
              cutoff: past.activity_window.through,
              snapshot: past.activity_window.snapshot,
              pageCorrections: past.activity_window.changes,
            }
          : {}),
        funds: cash
          ? {
              currency: "pUSD",
              observed: cash.observed,
              coverage: cash.coverage,
              balance: cash.balance,
              reserved: cash.source?.reserved ?? null,
              afterOpenOrders: cash.available,
              cashAfterCommitments: cash.order_limits?.available ?? null,
              nextBuyCeilingIncludingFees: cash.order_limits?.debit_limit ?? null,
              closedOnly: cash.closed_only,
              allowances: cash.allowances,
              orderLimits: cash.order_limits ?? null,
              openOrders: cash.orders ?? null,
            }
          : null,
        rows: activity ?? trades ?? inventory,
      }
      const file = new Blob([JSON.stringify(report, null, 2)], { type: "application/json" })
      const until = await facts.verifyPage(
        section,
        positions ? "positions" : view === "trades" ? "trades" : "activity",
        view === "open" && !!facts.past,
        signal
      )
      signal.throwIfAborted()
      if (!navigator.onLine || performance.now() >= until) throw Error()
      download(file, "polysia-statement-page.json")
      setProgress({
        scope,
        pending: false,
        message: "Private page prepared. Keep it safe after removing the account.",
      })
    } catch {
      if (!signal.aborted)
        setProgress({
          scope,
          pending: false,
          message: "No page downloaded. Check access and refresh the statement.",
        })
    } finally {
      if (transfer.current === controller) transfer.current = null
    }
  }
  return (
    <section
      className="grid gap-3 p-4 border-t @min-[56rem]:col-span-2 @max-[42rem]:order-2 min-w-0 wrap-anywhere"
      hidden={area === "orders" && !cash?.order_limits}
      aria-labelledby={id}
    >
      <h2 id={id} tabIndex={-1} className={listing ? undefined : "sr-only"}>
        Account statement
      </h2>
      {facts.grant && (
        <Period
          editor={editor}
          through={summary?.through}
          snapshot={summary?.snapshot}
          read={facts.period}
          area={area}
          label={label}
          retry={facts.retryHistory}
          refreshing={facts.refreshingHistory}
          open={() => navigate("reports")}
        />
      )}
      {cash?.order_limits && (
        <section aria-label="Mandate limits" className="grid gap-1">
          <h3>
            {cash.order_limits.execution === "live"
              ? "Live · Real funds"
              : "Isolated execution · No real funds"}
          </h3>
          <p>
            Cash after commitments {cash.order_limits.available} pUSD · Local commitments still to
            post {cash.order_limits.unposted} pUSD · {utc(cash.observed)}
          </p>
          <p>
            Next buy ceiling · {buyCeiling(cash.order_limits)}. Fee budget remaining{" "}
            {cash.order_limits.fee_limit} pUSD · Instructions remaining{" "}
            {cash.order_limits.instructions_left}.
          </p>
          {cash.order_limits.uncommitted_shares.map(({ asset, shares }) => (
            <p key={asset}>
              Asset {asset} · {shares} shares after open sells. Sale permission unverified.
            </p>
          ))}
        </section>
      )}
      {listing && (
        <>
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
              {utc(held.observed)}. Provider valuation. Cash is shown separately in pUSD. Inactive
              markets or combinations may be missing. This is not a complete equity mark.
            </p>
          )}
          {cash?.source && (
            <p>
              Wallet-wide orders as of {utc(cash.observed)}. Check Polymarket for cancellation and
              settlement.
            </p>
          )}
          <div className="flex flex-wrap gap-3 items-end">
            <ChoiceMenu label="Statement section" options={views} value={view} onChange={select} />
            <InputField
              name="statement-filter"
              containerClass="flex-1 basis-64"
              label="Filter these records"
              placeholder="Search this list…"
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
          <div className="text-muted-foreground grid gap-1">
            <p className="font-medium text-body">
              {view === "trades"
                ? "Polymarket CLOB · Current signer only"
                : "Polymarket Data API · Selected wallet"}{" "}
              {section && "· Read " + utc(section.observed)}
            </p>
            <p className="max-w-prose">
              Wallet activity and signer trades can show the same transaction. Keep their totals
              separate. Only a settled receipt verifies origin and actual fees.
            </p>
            {historyRetained && !positions && (
              <p>Refresh failed. Showing the last verified report.</p>
            )}
            {view === "activity" && past?.activity_window && (
              <>
                <p>
                  Statement cutoff {utc(past.activity_window.through)} ·{" "}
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
                            {current.shares ?? "unknown"} shares · Price{" "}
                            {current.price ?? "unknown"}
                          </p>
                        </div>
                      ))}
                    </CollapsibleContent>
                  </Collapsible>
                )}
              </>
            )}
          </div>
          {missingPositions && (
            <div className="flex items-center flex-wrap gap-2">
              <strong className="text-warning">Positions unavailable.</strong>
              <Button
                variant="outline"
                disabled={facts.refreshingPositions}
                onClick={() => void facts.retryPositions()}
              >
                Check positions
              </Button>
            </div>
          )}
          {missingHistory && (
            <div className="flex items-center flex-wrap gap-2">
              <strong className="text-warning">
                {historyRetained
                  ? "History refresh failed. Showing the previous reading."
                  : "History unavailable."}
              </strong>
              <Button
                variant="outline"
                disabled={facts.refreshingHistory}
                onClick={() => void facts.retryHistory()}
              >
                Retry history
              </Button>
            </div>
          )}
          <p role="status" className="font-medium">
            {!results &&
            (missingHistory || missingPositions || pageFailed || facts.continuationFailed)
              ? "No verified page to export."
              : !results
                ? "Waiting for verified records."
                : "This page · " +
                  results.length +
                  (results.length === 1 ? " matching record" : " matching records") +
                  " · " +
                  (next
                    ? "More pages available"
                    : complete
                      ? view === "activity" && pageIndex + 1 < total
                        ? "More pages available"
                        : "End of this feed"
                      : "Partial coverage. Totals unavailable. Refresh history to check for missing records.")}
          </p>
          {section && results && !walking && (
            <div className="flex items-center flex-wrap gap-2">
              <Button
                variant="outline"
                disabled={!exportable || notice?.pending}
                focusableWhenDisabled
                onClick={exportPage}
              >
                Download statement page
              </Button>
              <span className="text-caption text-muted-foreground">
                Private JSON · Matching rows, page corrections and current funds.
                {historyRetained && " Refresh history to verify access before downloading."}
              </span>
            </div>
          )}
          {notice && <p role="status">{notice.message}</p>}
          <ul className="divide-y [&>li]:py-3 wrap-anywhere tabular-nums [&_code]:select-all">
            {results?.slice(0, size)}
          </ul>
          {results && results.length > size && (
            <Button variant="outline" onClick={() => more(size + 8)}>
              Show more records
            </Button>
          )}
        </>
      )}
    </section>
  )
}
