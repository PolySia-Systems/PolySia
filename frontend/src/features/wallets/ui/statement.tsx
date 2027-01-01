import { useLayoutEffect, useRef, useState } from "react"
import { Button, Field, Feedback, Pair } from "@/components/controls"
import { Evidence } from "@/components/evidence"
import { download } from "@/platform/format/download"
import { type useAccount, useLocalName } from "../state/use-connections"
import { contributions, type useStatementSelection } from "../state/use-statement"

type Account = ReturnType<typeof useAccount>
type Selection = ReturnType<typeof useStatementSelection>
const sections = {
  activity: "Wallet activity",
  trades: "Signer trades",
  open: "Open positions",
  redeemable: "Redeemable",
  closed: "Closed positions",
}

export function Statement({ data, selection }: { data: Account; selection: Selection }) {
  const { view, choose } = selection
  const { cash, past, pageIndex, more, historyRetained } = data
  const [query, filter] = useState("")
  const [limit, show] = useState(8)
  const text = useLocalName()
  const activity = view === "activity",
    trades = view === "trades",
    positions = !activity && !trades
  const section = more
    ? data.continued
    : positions
      ? data.held
      : activity && pageIndex
        ? data.older
        : past
  const window = activity ? section?.activity_window : undefined
  const pages = window ? Math.ceil(Math.max(window.records, window.corrections, 1) / 100) : 1
  const next = section?.next_pages?.find(
    (link) => link.feed === (trades ? "trades" : view.toUpperCase())
  )
  const complete = more
    ? section?.reached_end
    : trades
      ? section?.signer_covered
      : view === "closed"
        ? section?.closed_covered
        : view === "redeemable"
          ? section?.redeemable_covered
          : section?.coverage === "complete"
  const search = query.trim().toLowerCase()
  function matches(...fields: (string | null | undefined)[]) {
    return !search || fields.some((value) => value?.toLowerCase().includes(search))
  }
  const events = activity
    ? section?.movements?.filter((m) =>
        matches(
          m.market,
          m.kind,
          m.transaction,
          m.occurred,
          m.outcome,
          m.side,
          m.condition,
          m.asset
        )
      )
    : undefined
  const signed = trades
    ? section?.trades?.filter((t) =>
        matches(
          t.trade,
          t.asset,
          t.side,
          t.transaction,
          t.order,
          t.state,
          t.matched,
          t.receipt?.origin,
          t.receipt?.intent
        )
      )
    : undefined
  const inventory = positions
    ? section?.positions
        ?.filter(
          (r) =>
            r.state === view.toUpperCase() && matches(r.market, r.outcome, r.asset, r.condition)
        )
        .map((r) => ({
          ...r,
          contributions: r.state === "OPEN" ? contributions(data, r.asset, r.shares) : undefined,
        }))
    : undefined
  const rows = events ?? signed ?? inventory
  const exportable = !!(
    section &&
    rows &&
    data.grant &&
    data.verifyPage &&
    !historyRetained &&
    !text.warning
  )
  const transfer = useRef<AbortController | null>(null)
  const [progress, notify] = useState("")
  const [pending, wait] = useState(false)
  const identity = [view, search, more, pageIndex, section, cash, past, data.grant, exportable]
  const [previous, remember] = useState(identity)
  if (identity.some((value, i) => value !== previous[i])) {
    remember(identity)
    wait(false)
    notify("")
    if (identity.slice(0, 4).some((value, i) => value !== previous[i])) show(8)
  }
  useLayoutEffect(() => {
    return () => {
      transfer.current?.abort()
      transfer.current = null
    }
  }, [section, cash, view, search, more, pageIndex, past, data.grant, exportable])
  async function save() {
    if (!section || !exportable || !data.verifyPage || transfer.current) return
    const controller = new AbortController()
    transfer.current = controller
    const { signal } = controller
    wait(true)
    notify("Verifying this page, funds and access…")
    try {
      const payload = {
        version: 3,
        mode: "provider",
        wallet: section.wallet,
        revision: section.revision,
        signer: data.signer,
        source: trades ? "Polymarket CLOB · current signer" : "Polymarket Data API · wallet",
        view,
        observed: section.observed,
        verifiedAt: section.verified_at,
        filter: search,
        filtered: !!search,
        page: activity ? pageIndex + 1 : (more?.index ?? 0) + 1,
        scope: "Matching rows on this page only",
        reachedEnd: !!complete && !next && (!activity || pageIndex + 1 >= pages),
        ...(window
          ? { coverage: window.reason, cutoff: window.through, pageCorrections: window.changes }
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
        rows,
      }
      const file = new Blob([JSON.stringify(payload, null, 2)], { type: "application/json" })
      const until = await data.verifyPage(
        section,
        positions ? "positions" : trades ? "trades" : "activity",
        view === "open" && !!past,
        signal
      )
      signal.throwIfAborted()
      if (!navigator.onLine || performance.now() >= until) throw Error()
      download(file, "polysia-statement-page.json")
      notify("Private page prepared. Keep it safe after removing the account.")
    } catch {
      if (!signal.aborted) notify("No page downloaded. Check access and refresh the statement.")
    } finally {
      if (transfer.current === controller) {
        transfer.current = null
        wait(false)
      }
    }
  }
  function first() {
    data.readPage(0)
    data.readMore(undefined)
    show(8)
  }
  return (
    <div className="wstack">
      <div className="wflex">
        <label className="wstack">
          Statement section
          <select
            className="wselect"
            value={view}
            onChange={(e) => {
              first()
              choose(e.target.value as Selection["view"])
              filter("")
              text.clear()
            }}
          >
            {Object.entries(sections).map(([key, title]) => (
              <option key={key} value={key}>
                {title}
              </option>
            ))}
          </select>
        </label>
        <Field label="Filter this page" value={query} {...text.field(filter)} />
        <Button
          disabled={positions ? data.refreshingPositions : data.refreshingHistory}
          onClick={() => {
            first()
            void (positions ? data.retryPositions() : data.retryHistory())
          }}
        >
          Refresh {positions ? "positions" : "activity"}
        </Button>
      </div>
      {text.warning && <p role="alert">{text.warning}</p>}
      {data.returned && <p role="alert">History changed. Returned to the first page.</p>}
      {historyRetained && (
        <p role="alert">
          Earlier activity retained. Refresh incomplete. Attribution and export unavailable.
        </p>
      )}
      {section ? (
        <>
          <Pair label={trades ? "Current signer" : "Wallet observation"}>{section.observed}</Pair>
          <p>
            {rows
              ? rows.length + " matching records on this page"
              : "No verified records for this section."}{" "}
            {complete && !next ? "End of feed." : "Partial coverage. Totals unavailable."}
          </p>
          {window && (
            <>
              <Pair label="Wallet history">
                {window.records} records · {window.corrections} corrections · {window.reason}
              </Pair>
              {!!window.changes.length && (
                <Evidence title="Corrections on this page" value={window.changes} />
              )}
            </>
          )}
          {positions && section.holdings.length > 0 && (
            <Evidence title="Held assets and exact units" value={section.holdings} />
          )}
          {!!rows?.length && (
            <ul className="wstack">
              {events?.slice(0, limit).map((m) => (
                <li className="wstack" key={m.reference}>
                  <Pair label={[m.kind, m.side].filter(Boolean).join(" ")}>
                    {m.amount_usdc === null ? "Amount unknown" : m.amount_usdc + " USDC"}
                  </Pair>
                  <span>
                    {m.occurred} · {m.market} {m.outcome}
                  </span>
                  {m.shares != null && (
                    <span>
                      {m.shares} shares {m.price != null && "· " + m.price + " USDC/share"}
                    </span>
                  )}
                  <Evidence title="Transaction and source" value={m} />
                </li>
              ))}
              {signed?.slice(0, limit).map((t) => (
                <li className="wstack" key={t.trade + "/" + t.order}>
                  <Pair label={t.side + " · " + t.state}>
                    {t.shares} shares · {t.price} pUSD/share
                  </Pair>
                  <code>{t.trade}</code>
                  {t.receipt ? (
                    <>
                      <Pair
                        label={
                          t.receipt.origin === "manual"
                            ? "Manual · settled fee"
                            : "Copy · settled fee"
                        }
                      >
                        {t.receipt.fee} pUSD
                      </Pair>
                      <code>{t.receipt.intent}</code>
                      <Button
                        onClick={() => {
                          const target = document.getElementById("receipt-" + t.receipt!.intent)
                          if (target) {
                            target.focus()
                            target.scrollIntoView({ block: "start" })
                          } else
                            notify(
                              "This receipt is outside the current mandate. Check the order reference under attribution."
                            )
                        }}
                      >
                        View order receipt
                      </Button>
                    </>
                  ) : (
                    <span>{t.outside ? "Outside this application" : "Origin unknown"}</span>
                  )}
                  <Evidence title="Order and attribution" value={t} />
                </li>
              ))}
              {inventory?.slice(0, limit).map((r) => (
                <li className="wstack" key={r.asset}>
                  <Pair label={r.market ?? r.asset}>
                    {r.outcome} · {r.shares} shares
                  </Pair>
                  <Pair label="Current value">{r.current_value} USDC</Pair>
                  {r.contributions?.unresolved && <p role="alert">{r.contributions.unresolved}</p>}
                  <Evidence title="Cost, fees and attribution" value={r} />
                </li>
              ))}
            </ul>
          )}
          <div className="wflex">
            {rows && rows.length > limit && (
              <Button onClick={() => show(limit + 8)}>Show more records</Button>
            )}
            {window && (
              <>
                Page {pageIndex + 1} of {pages}
                {pageIndex > 0 && (
                  <Button onClick={() => data.readPage(pageIndex - 1)}>Newer activity</Button>
                )}
                {pageIndex + 1 < pages && (
                  <Button onClick={() => data.readPage(pageIndex + 1)}>Older activity</Button>
                )}
              </>
            )}
            {next && (
              <Button onClick={() => data.readMore(next)}>
                Next {sections[view].toLowerCase()}
              </Button>
            )}
            {data.grant && (
              <Button disabled={!exportable || pending} onClick={() => void save()}>
                Download page JSON
              </Button>
            )}
          </div>
          <Feedback busy={pending}>{progress}</Feedback>
        </>
      ) : (
        <p role="status">
          {data.pageFailed || data.continuationFailed
            ? "Page unavailable. Return to the first page and check access."
            : more || pageIndex || (positions ? data.reading : data.checking)
              ? "Checking this page…"
              : "Reading unavailable. Try refreshing."}
        </p>
      )}
      {(more || pageIndex > 0) && <Button onClick={first}>First page</Button>}
    </div>
  )
}
