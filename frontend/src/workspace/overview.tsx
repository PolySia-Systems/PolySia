import { useActivityNotices, ReadReminder } from "./privacy"
import { Privacy } from "@/components/private"
import { useContext, useLayoutEffect } from "react"
import { ActionCenter } from "./shell"
import { buyCeiling } from "@/domain/capacity"
import { Fragment } from "react"
import { ArrowUpRight, CircleAlert, RefreshCw, ShieldCheck, ShieldAlert } from "lucide-react"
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
  open: (wallet: string, anchor: string) => void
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
      <dl className="grid gap-x-4 gap-y-3 grid-cols-[repeat(auto-fit,minmax(min(100%,10rem),1fr))] rounded-control border bg-background p-3 tabular-nums [&_dt]:text-caption [&_dt]:text-muted-foreground [&_dd]:mt-0.5 [&_dd]:text-base [&_dd]:font-semibold [&_dd]:text-foreground">
        <div>
          <dt>Cash balance</dt>
          <dd className="font-semibold">{value(cash?.balance, "pUSD")}</dd>
        </div>
        <div>
          <dt>{cash?.order_limits ? "Cash after commitments" : "After open buys"}</dt>
          <dd>{value(cash?.order_limits?.available ?? cash?.available, "pUSD")}</dd>
        </div>
        <div>
          <dt>Next buy ceiling</dt>
          <dd className={"text-sm! " + (restricted ? "text-warning!" : "")}>
            {buyCeiling(cash?.order_limits, restricted)}
          </dd>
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
      {cash?.order_limits && (
        <p>
          Local commitments {cash.order_limits.unposted} pUSD · Fee budget left{" "}
          {cash.order_limits.fee_limit} pUSD · {cash.order_limits.execution}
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
    <div className="grid gap-2 border-t pt-2">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
        <p className="font-medium text-foreground">Account balances</p>
        <TradingWallet
          accounts={scope.accounts}
          value={row?.wallet ?? ""}
          choose={select}
          busy={false}
        />
        {!row && (
          <p className="text-muted-foreground">
            Select a wallet to check its balances and commitments.
          </p>
        )}
      </div>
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
            <Button
              id="inspect-account-overview"
              variant="outline"
              onClick={(event) => open(row.wallet, event.currentTarget.id)}
            >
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
      ) : null}
    </div>
  )
}

export function Overview({
  visible,
  accounts,
  operations,
  ...selection
}: Selection & {
  visible: boolean
  accounts: (intent?: string) => VisitLink
  operations: VisitLink
}) {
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
    readEnding,
  } = useOverview()
  const active = alerts?.events.filter((e) => e.active) ?? []
  const lastPoll =
    scans?.holders.length && scans.holders.every((h) => h.last_poll_ms !== null)
      ? Math.min(...scans.holders.map((h) => h.last_poll_ms!))
      : undefined
  const summary = record?.snapshot
  useActivityNotices(
    summary && [summary.connections, summary.blocked].join("/"),
    alerts && [alerts.mode, ...active.map((e) => e.reference).sort()].join("/")
  )
  const state = summary?.restriction ?? fallback?.state
  const item = summary?.priority
  const urgent = !!record?.pending || pendingUnverified
  const masked = useContext(Privacy)
  const { expanded, flag, reportConnection, noteOrders } = useContext(ActionCenter)
  const connected = !!summary && summary.connections > summary.blocked
  useLayoutEffect(() => {
    reportConnection(connected && !masked)
    return () => reportConnection(false)
  }, [reportConnection, connected, masked])
  useLayoutEffect(() => {
    if (expanded && visible && !masked && summary && !pendingUnverified) noteOrders(true)
  }, [expanded, visible, masked, summary, pendingUnverified, noteOrders])
  const attention =
    urgent ||
    !summary ||
    checking ||
    !alerts ||
    alerts.mode === "unverified" ||
    active.length > 0 ||
    state !== "open"
  const message =
    [
      urgent ? "An unresolved order may still fill. Review it in Accounts." : "",
      state === "halted"
        ? "Live halted for all accounts."
        : state === "entries_paused"
          ? "New entries paused for all accounts."
          : "",
      readEnding ? "Read access ends in under five minutes." : "",
    ]
      .filter(Boolean)
      .join(" ") || (attention ? "Check account restrictions and alerts before continuing." : "")
  useLayoutEffect(() => {
    flag(message)
    return () => flag("Checking restrictions and alerts.")
  }, [message, flag])
  const reminder = readEnding && !masked ? <ReadReminder /> : null
  if (!visible) return reminder
  const blocked = state === "halted" || state === "entries_paused"
  const stateLabel = state
    ? state === "halted"
      ? "Live halted"
      : state === "entries_paused"
        ? "Entries paused"
        : "No installation hold"
    : checking
      ? "Checking restrictions…"
      : "Restrictions unverified"
  const obligation = pendingUnverified
    ? "Earlier order unresolved. Current status unknown."
    : item
      ? `${item.sale_shares ? item.sale_shares + " shares in sale" : item.reserve + " pUSD reserved"}. ${
          {
            reserved: "Awaiting dispatch.",
            uncertain: "May still fill.",
            partial: "Partial fill. Check the remainder.",
            disputed: "Conflicting evidence. Check settlement.",
            settling: "Settlement pending.",
          }[item.status]
        }`
      : "Unresolved order. It may still fill."
  const StatusIcon = blocked || !state ? ShieldAlert : ShieldCheck
  if (masked)
    return (
      <section aria-label="Owner overview" data-entry-decision={urgent ? "order" : "normal"}>
        <p role="status">
          {stateLabel} · Private details hidden.{" "}
          {urgent
            ? "Unresolved order may still fill. Show details to review it."
            : "Check restrictions before acting."}{" "}
          <a {...operations}>Operations</a>
        </p>
      </section>
    )
  const status = (
    <h2
      className={
        "flex items-center gap-2 text-base " +
        (blocked || !state ? "text-warning" : "text-foreground")
      }
    >
      <StatusIcon aria-hidden className="size-[1.125rem] shrink-0" />
      {stateLabel}
    </h2>
  )
  return (
    <section
      aria-label="Owner overview"
      data-entry-decision={urgent ? "order" : record || !checking ? "normal" : undefined}
      className="@container grid gap-2 empty:hidden text-caption wrap-anywhere"
    >
      {urgent && (
        <section
          aria-label="Order requiring attention"
          data-entry-end=""
          className="grid gap-1 rounded-control border border-warning/40 bg-warning/5 px-3 py-1 leading-tight @max-[22rem]:px-1"
        >
          {status}
          <div className="flex flex-wrap items-center justify-between gap-1">
            <div
              role="alert"
              className="flex min-w-0 items-center gap-2 font-semibold text-warning"
            >
              <CircleAlert aria-hidden className="size-4 shrink-0" />
              <span>{obligation}</span>
            </div>
            <a
              {...accounts(item?.intent)}
              aria-label={obligation + " Inspect obligations"}
              aria-describedby={item ? "order-wallet" : undefined}
            >
              Inspect obligations <ArrowUpRight aria-hidden className="size-3.5" />
            </a>
          </div>
          {item && (
            <Collapsible key={item.intent}>
              <CollapsibleTrigger className="max-w-full py-1">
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
              <CollapsibleContent className="grid gap-1 pb-2">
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
      {reminder}
      {(expanded || urgent) && (
        <div id="account-overview" tabIndex={-1} className="@container grid gap-3 wrap-anywhere">
          <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1">
            <div className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1">
              {!urgent && status}
              <span className="text-muted-foreground">
                Installation {session.target?.slice(-8)} · v{session.version}
              </span>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              {!urgent && <a {...accounts()}>Account access</a>}
              <a {...operations}>Controls and alerts</a>
              <Button
                variant="ghost"
                disabled={checking}
                focusableWhenDisabled
                onClick={() => void refresh()}
              >
                <RefreshCw aria-hidden /> Refresh overview
              </Button>
            </div>
          </div>
          {fallback && (
            <p role="status" className="text-warning">
              Installation revision {fallback.revision} · Account access and outstanding orders
              unverified.
            </p>
          )}
          <div className="flex flex-wrap items-baseline gap-x-4 gap-y-1 text-muted-foreground">
            {summary && (
              <p>
                <span className="font-medium text-foreground">
                  {summary.connections
                    ? summary.connections +
                      " connections · " +
                      summary.blocked +
                      " paused or unavailable"
                    : "No connected account"}
                </span>
                {" · As of "}
                {utc(summary.observed)} · Separate trading permission required
              </p>
            )}
            <p>
              Alerts{" "}
              <span className={active.length ? "font-medium text-warning" : "text-foreground"}>
                {alerts?.mode ?? "unverified"}
              </span>
              {alerts?.observed && <> · {utc(alerts.observed * 1000)}</>}
              {active.length > 0 && (
                <> · Needs attention · {active.map((e) => e.category).join(", ")}</>
              )}
            </p>
            {scans ? (
              <p>
                {scans.holders.length} Shadow subscriptions
                {lastPoll !== undefined
                  ? " · Oldest last poll " + utc(lastPoll)
                  : scans.holders.length
                    ? " · Polls unverified"
                    : ""}
              </p>
            ) : (
              summary && <p>{summary.supervised} Shadow subscriptions · Polls unverified</p>
            )}
          </div>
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
        </div>
      )}
    </section>
  )
}

export function OrderWarning() {
  const status = useOrderAttention()
  const unavailable = status.isError || status.isPaused
  if (status.data?.pending)
    return (
      <Alert>
        {unavailable && "Current status unverified. "}An unresolved order may still fill, even after
        disconnection. Check account access to review it before acting again.
      </Alert>
    )
  if (unavailable)
    return <p role="status">Order status unavailable. Check account access before acting.</p>
  return null
}
