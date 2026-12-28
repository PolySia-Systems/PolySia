import { Fragment } from "react"
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible"
import { CopyProgress, CopyTiming } from "./copy-progress"
import type { AccountWork } from "@/platform/preferences/attention"
import { TradingWallet } from "@/components/trading-wallet"
import { Alert } from "@/components/ui/alert"
import {
  useOverviewAccounts,
  useOverviewFunds,
  useOrderAttention,
  useOverview,
} from "@/platform/preferences/attention"
import { Button } from "@/components/ui/button"
import type { VisitLink } from "./navigation"
import { utc } from "@/platform/format/time"

type Selection = {
  selected: string | null
  select: (wallet: string | null) => void
  open: (wallet: string) => void
}
type Account = NonNullable<ReturnType<typeof useOverviewAccounts>["row"]>

function Funds({
  lifetime,
  row,
  restricted,
}: {
  lifetime: string
  row: Account
  restricted: boolean
}) {
  const { cash, held, checking, blocked } = useOverviewFunds(lifetime, row)
  if (blocked) return <p role="alert">Access changed. Verify this account before continuing.</p>
  const value = (n: string | null | undefined, currency: string) =>
    n == null ? "Unknown" : n + " " + currency
  return (
    <div className="grid gap-1">
      <dl className="grid gap-3 grid-cols-[repeat(auto-fit,minmax(min(100%,10rem),1fr))] tabular-nums">
        <div>
          <dt>Cash balance</dt>
          <dd className="font-semibold">{value(cash?.balance, "pUSD")}</dd>
        </div>
        <div>
          <dt>Available for debits</dt>
          <dd>{restricted ? "Withheld" : value(cash?.order_limits?.available, "pUSD")}</dd>
        </div>
        <div>
          <dt>Open buy commitments</dt>
          <dd>{value(cash?.source?.reserved, "pUSD")}</dd>
        </div>
        <div>
          <dt>Open orders</dt>
          <dd>{cash?.orders?.length ?? "Unknown"}</dd>
        </div>
        <div>
          <dt>Open positions</dt>
          <dd>{held?.coverage === "complete" ? held.holdings.length : "Unknown"}</dd>
        </div>
        <div>
          <dt>Provider position value</dt>
          <dd>{value(held?.portfolio_usdc, "USDC")}</dd>
        </div>
      </dl>
      {cash && !cash.order_limits && cash.available != null && (
        <p>After open buys {value(cash.available, "pUSD")} · Local debit capacity unverified.</p>
      )}
      {cash?.order_limits && (
        <p>
          Local commitments {cash.order_limits.unposted} pUSD · Mandate ceiling before installation
          restrictions {cash.order_limits.debit_limit} pUSD including fees ·{" "}
          {cash.order_limits.execution}
        </p>
      )}
      <p className="text-muted-foreground" role="status">
        {checking && "Checking balances… "}
        {cash && (
          <>
            Funds {utc(cash.observed)} · {cash.coverage}.{" "}
          </>
        )}
        {held && (
          <>
            Positions {utc(held.observed)} · {held.coverage}.{" "}
          </>
        )}
        {restricted
          ? "Trading capacity is withheld until restrictions and obligations are verified. "
          : cash?.available == null
            ? "Check wallet-wide orders, holds and allowances. "
            : "Each order still needs a price and fee check. "}
        {cash?.closed_only && "Closing only. "}
        {held?.portfolio_usdc != null &&
          "Provider valuation may omit inactive markets or combinations. Full equity is unverified."}
      </p>
    </div>
  )
}

function AccountSummary({
  selected,
  select,
  open,
  work,
  restricted,
}: Selection & { work: AccountWork[]; restricted: boolean }) {
  const { scope, row, readable } = useOverviewAccounts(selected)
  const activity =
    row && readable
      ? work.find(
          (w) =>
            w.wallet === row.wallet && w.operation === row.operation && w.revision === row.revision
        )
      : undefined
  if (!scope) return <p role="status">Account access unverified. Private balances hidden.</p>
  return (
    <div className="grid gap-2">
      <TradingWallet
        accounts={scope.accounts}
        value={row?.wallet ?? ""}
        choose={select}
        busy={false}
      />
      {row ? (
        <Fragment
          key={JSON.stringify([
            scope.lifetime,
            row.wallet,
            row.session,
            row.operation,
            row.revision,
          ])}
        >
          <div className="flex flex-wrap gap-2 items-center">
            <p>
              Trading wallet <bdi>{row.wallet}</bdi> ·{" "}
              {readable ? "Read access" : row.paused ? "Paused" : "Verify access"}
            </p>
            <Button variant="outline" onClick={() => open(row.wallet)}>
              Inspect this account
            </Button>
          </div>
          {activity ? (
            <CopyProgress work={activity} summary />
          ) : (
            readable && <p>Copy activity unverified. Check the account before acting.</p>
          )}
          {readable && <Funds lifetime={scope.lifetime} row={row} restricted={restricted} />}
          {activity && <CopyTiming work={activity} />}
        </Fragment>
      ) : (
        <p>Select a wallet to check its balances and commitments.</p>
      )}
    </div>
  )
}

export function Overview({
  accounts,
  operations,
  ...selection
}: Selection & { accounts: (intent?: string) => VisitLink; operations: VisitLink }) {
  const {
    record,
    pendingUnverified,
    fallback,
    checking,
    refresh,
    alerts,
    scans,
    session,
    connections,
  } = useOverview()
  const active = alerts?.events.filter((e) => e.active) ?? []
  const lastPoll =
    scans?.holders.length && scans.holders.every((h) => h.last_poll_ms !== null)
      ? Math.min(...scans.holders.map((h) => h.last_poll_ms!))
      : undefined
  const summary = record?.snapshot
  const state = summary?.restriction ?? fallback?.state
  const item = summary?.priority
  const urgent = !!record?.pending || pendingUnverified
  return (
    <section aria-label="Owner overview" className="grid gap-2 border-b pb-3 text-sm wrap-anywhere">
      <div className="flex flex-wrap gap-x-4 gap-y-1 items-baseline">
        <h2>
          {state
            ? state === "halted"
              ? "Live halted"
              : state === "entries_paused"
                ? "Entries paused"
                : "No installation hold"
            : checking
              ? "Checking restrictions…"
              : "Restrictions unverified"}
        </h2>
        <span>
          Installation {session.target?.slice(-8)} · v{session.version}
        </span>
      </div>
      {urgent && (
        <section aria-label="Order requiring attention" className="grid gap-1">
          <div role="alert">
            <a
              {...accounts(item?.intent)}
              aria-labelledby="inspect-obligation"
              aria-describedby={item ? "order-risk order-wallet" : "order-risk"}
            >
              <span className="flex min-w-0 flex-wrap items-center gap-x-3 py-1 text-start">
                <span id="order-risk" className="min-w-0">
                  {pendingUnverified ? (
                    "Earlier order unresolved. Current status unknown."
                  ) : item ? (
                    <>
                      <strong className="tabular-nums">{item.reserve} pUSD</strong> reserved.{" "}
                      {
                        {
                          reserved: "Awaiting dispatch.",
                          uncertain: "May still fill.",
                          partial: "Partial fill. Check the remainder.",
                          disputed: "Conflicting evidence. Check settlement.",
                          settling: "Settlement pending.",
                        }[item.status]
                      }
                    </>
                  ) : (
                    "Unresolved order. It may still fill."
                  )}
                </span>
                <span id="inspect-obligation" className="underline">
                  Inspect obligations
                </span>
              </span>
            </a>
          </div>
          {item && (
            <Collapsible key={item.intent}>
              <CollapsibleTrigger className="max-w-full">
                <span className="min-w-0" id="order-wallet">
                  {selection.selected
                    ? selection.selected === item.wallet
                      ? "Selected wallet"
                      : "Another wallet"
                    : "Order wallet"}{" "}
                  ·{" "}
                  <bdi>
                    {item.wallet.slice(0, 6)}…{item.wallet.slice(-6)}
                  </bdi>{" "}
                  · {item.status}
                </span>
              </CollapsibleTrigger>
              <CollapsibleContent>
                <p>
                  Trading wallet <bdi>{item.wallet}</bdi>
                </p>
                <p>
                  Intent <bdi>{item.intent}</bdi> · The reserve belongs to this instruction only.
                  Open orders alone cannot establish spendable cash.
                </p>
              </CollapsibleContent>
            </Collapsible>
          )}
        </section>
      )}
      <div className="flex flex-wrap gap-x-3 items-center">
        {summary && (
          <span>As of {utc(summary.observed)} · Separate trading permission required</span>
        )}
      </div>
      {fallback && (
        <p>
          Installation revision {fallback.revision} · Account access and outstanding orders
          unverified.
        </p>
      )}
      <p>
        Alerts {alerts?.mode ?? "unverified"}
        {alerts?.observed && <> · {utc(alerts.observed * 1000)}</>}
        {active.length > 0 && <> · Needs attention · {active.map((e) => e.category).join(", ")}</>}
        {scans && (
          <>
            {" "}
            · {scans.holders.length} Shadow subscriptions
            {lastPoll !== undefined
              ? " · Oldest last poll " + utc(lastPoll)
              : scans.holders.length
                ? " · Polls unverified"
                : ""}
          </>
        )}
      </p>
      {!!connections && (
        <AccountSummary
          {...selection}
          work={summary?.work ?? []}
          restricted={
            !summary ||
            state !== "open" ||
            (urgent && (!item || item.wallet === selection.selected))
          }
        />
      )}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          {summary && (
            <p>
              {summary.connections
                ? summary.connections +
                  " connections · " +
                  summary.blocked +
                  " paused or unavailable"
                : "No connected account"}{" "}
              {!scans && <> · {summary.supervised} Shadow subscriptions</>}
            </p>
          )}
          <p className="text-muted-foreground">
            {!connections && "Explore traders or open account access. "}
            Check current supervision and alerts in Operations.
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          {!urgent && <a {...accounts()}>Account access</a>}
          <a {...operations}>Controls and alerts</a>
          <Button variant="ghost" disabled={checking} onClick={() => void refresh()}>
            Refresh overview
          </Button>
        </div>
      </div>
    </section>
  )
}

export function OrderWarning() {
  const status = useOrderAttention()
  if (status.isError || status.isPaused)
    return <p role="status">Order status unavailable. Check account access before acting.</p>
  if (status.data?.pending)
    return (
      <Alert>
        An unresolved order may still fill, even after disconnection. Check account access to review
        it before acting again.
      </Alert>
    )
  return null
}
