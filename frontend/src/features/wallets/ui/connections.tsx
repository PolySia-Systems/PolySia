import { useId, useLayoutEffect, useRef, useState } from "react"
import {
  CircleAlert,
  FlaskConical,
  LockKeyhole,
  Pause,
  Play,
  ShieldCheck,
  Wallet,
} from "lucide-react"
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible"
import { Button } from "@/components/ui/button"
import { Card } from "@/components/ui/card"
import { Alert } from "@/components/ui/alert"
import { Skeleton } from "@/components/ui/skeleton"
import { ChoiceMenu, ReadFailure, Segments } from "@/components/controls"
import { WalletAddress } from "@/financial/identity"
import { MetricValue } from "@/financial/values"
import { formatDecimal } from "@/financial/decimal"
import { utc, observationTime } from "@/platform/format/time"
import { useConnections, useAccount, type Access } from "../state/use-connections"
import { Activity } from "./activity"
import { Exposure } from "./exposure"

type Connection = ReturnType<typeof useConnections>
type Facts = ReturnType<typeof useAccount>
const states = {
  available: "Awaiting permission",
  pending: "Permission unconfirmed",
  rejected: "Permission denied",
  readable: "Read only",
  revoking: "Revocation unconfirmed",
  revoked: "Access revoked",
  expired: "Session expired",
  changed: "Session changed",
}

function Picker({
  accounts,
  value,
  choose,
  busy,
}: {
  accounts: Access[]
  value: string
  choose: (wallet: string) => void
  busy: boolean
}) {
  const unique = new Set(accounts.map((a) => a.label.trim().toLowerCase())).size === accounts.length
  const options = Object.fromEntries(
    accounts.map((a) => [a.wallet, unique ? a.label : a.label + " · " + a.wallet])
  )
  const props = { label: "Trading wallet", options, value, onChange: choose, disabled: busy }
  return accounts.length > 3 || !unique ? (
    <ChoiceMenu {...props} placeholder="Choose a wallet" className="w-full max-w-sm" />
  ) : (
    <Segments {...props} icons={{ [value]: <span aria-hidden>✓</span> }} />
  )
}

function Details({ row, facts }: { row: Access; facts?: Facts }) {
  return (
    <div className="grid gap-1 text-caption text-muted-foreground">
      <p>
        Signer ·{" "}
        <bdi dir="ltr" className="select-all font-mono text-xs">
          {row.signer}
        </bdi>
      </p>
      <p>
        Session · <bdi>{row.session}</bdi>
      </p>
      <p>Expires · {utc(row.expires)}</p>
      {row.operation && (
        <p>
          Request <bdi>{row.operation}</bdi> · revision {row.revision}
        </p>
      )}
      {facts?.cash?.source && <p>Funds · {utc(facts.cash.observed)}</p>}
      {facts?.held?.coverage === "complete" && <p>Positions · {utc(facts.held.observed)}</p>}
      {facts?.past?.coverage === "complete" && <p>History · {utc(facts.past.observed)}</p>}
    </div>
  )
}

function Permission({
  row,
  connection: { busy, change },
}: {
  row: Access
  connection: Connection
}) {
  const pending = row.status === "pending" || row.status === "revoking"
  const earlier = row.status === "changed" && row.operation
  return (
    <div className="grid gap-3 justify-items-start p-4 @min-[42rem]:px-7 @min-[42rem]:py-5">
      {pending ? (
        <Alert className="mb-0">
          Outcome unknown. Check the original request before acting. Closing this page does not
          cancel it.
        </Alert>
      ) : earlier ? (
        <Alert className="mb-0">
          A different session was offered. The earlier grant may still be active. Revoke it before
          reconnecting.
        </Alert>
      ) : row.status === "expired" ? (
        <p>Verify a new session before reconnecting.</p>
      ) : (
        <>
          {(row.status === "revoked" || row.status === "changed") && (
            <p>Private readings are hidden. Orders may remain open. Manage them at the venue.</p>
          )}
          <h3 className="text-lg">Allow PolySia to read {row.label}?</h3>
          <p>PolySia can view simulated balances, positions, orders and history at no cost.</p>
          <p>No trading, cancellation or withdrawals. Revoke access here at any time.</p>
          <p className="text-muted-foreground">
            The provider may return incomplete history or orders. Unverified amounts stay unknown.
          </p>
        </>
      )}
      <Details row={row} />
      {pending ? (
        <Button disabled={busy} focusableWhenDisabled onClick={() => change("reconcile")}>
          Check original request
        </Button>
      ) : earlier ? (
        <Button
          variant="outline"
          disabled={busy}
          focusableWhenDisabled
          onClick={() => change("revoke")}
        >
          Revoke earlier access
        </Button>
      ) : (
        row.status !== "expired" && (
          <Button disabled={busy} focusableWhenDisabled onClick={() => change("connect")}>
            Allow simulated reading · {row.label}
          </Button>
        )
      )}
    </div>
  )
}

function Cash({
  facts,
  exercise,
  orderId,
  review,
}: {
  facts: Facts
  exercise: boolean
  orderId: string
  review: () => void
}) {
  const { cash, held, past, waiting, checking, reading } = facts
  const buys = cash?.orders?.filter((order) => order.side === "BUY").length
  const sells = cash?.orders?.filter((order) => order.side === "SELL").length
  const available = cash?.available
  const digits = formatDecimal(available ?? null).length
  const large =
    cash?.source &&
    [cash.source.cash, cash.source.reserved].some((v) => formatDecimal(v).length > 12)
  const missing = !waiting && available == null
  const historyMissing = !checking && past?.history_count == null
  const positionsMissing = !reading && held?.coverage !== "complete"
  return (
    <>
      <div className="flex flex-wrap gap-1 items-baseline justify-between">
        <h3 className="text-base">Available cash</h3>
        {cash?.source && (
          <span className="text-caption text-muted-foreground">Observed {utc(cash.observed)}</span>
        )}
      </div>
      {waiting ? (
        <Skeleton className="h-10 w-36 max-w-full" role="status" aria-label="Checking cash" />
      ) : available == null ? (
        <strong className="text-2xl">Unknown</strong>
      ) : (
        <div
          className="font-semibold tabular-nums leading-tight"
          aria-label="Available cash in pUSD"
          role="group"
        >
          <span
            className={
              digits > 16 ? "text-xl" : digits > 9 ? "text-2xl" : "text-4xl @min-[48rem]:text-5xl"
            }
          >
            <MetricValue kind="amount" value={available} />
          </span>{" "}
          <span className="text-lg font-medium text-muted-foreground">pUSD</span>
        </div>
      )}
      {cash?.source && (
        <dl
          className={
            large ? "grid gap-2 mt-2" : "grid grid-cols-2 gap-3 mt-2 @max-[20rem]:grid-cols-1"
          }
        >
          <div>
            <dt className="text-muted-foreground">Balance</dt>
            <dd className="font-semibold mt-1">
              <MetricValue kind="amount" value={cash.source.cash} /> pUSD
            </dd>
          </div>
          <div>
            <dt className="text-muted-foreground">
              {cash.coverage === "complete" ? "Reserved to buy" : "Reported reserve"}
            </dt>
            <dd className="font-semibold mt-1">
              <MetricValue kind="amount" value={cash.source.reserved} /> pUSD
            </dd>
          </div>
        </dl>
      )}
      <p className="font-medium">
        {!!buys && (
          <strong className="text-warning">
            {buys} open {buys === 1 ? "buy" : "buys"} may still fill.{" "}
          </strong>
        )}
        {!!sells && (
          <strong className="text-warning">
            {sells} open {sells === 1 ? "sell" : "sells"} may still fill.{" "}
          </strong>
        )}
        {!exercise && <span>New buys disabled.</span>}
      </p>
      {!!cash?.orders?.length && (
        <Button variant="secondary" id={orderId + "-risk"} onClick={review}>
          Review open orders
        </Button>
      )}
      {(missing || historyMissing || positionsMissing) && (
        <Alert role="group" className="mt-1 mb-0 items-center flex-wrap px-3 py-2 gap-2">
          <CircleAlert aria-hidden />
          <div role="status" className="grid gap-1 flex-1 min-w-[min(100%,8rem)]">
            <strong>{missing ? "Available cash unknown" : "Equity unknown"}</strong>
            {missing && (
              <p>
                Funds or wallet-wide orders are unverified. A reported reserve cannot establish
                availability.
              </p>
            )}
            {positionsMissing && <p>Positions unknown.</p>}
            {historyMissing && <p>History missing. {missing && "Equity unknown."}</p>}
          </div>
          {historyMissing && (
            <Button
              variant="outline"
              type="button"
              disabled={facts.refreshingHistory}
              focusableWhenDisabled
              onClick={() => facts.retryHistory()}
            >
              {facts.refreshingHistory ? "Checking history…" : "Retry history"}
            </Button>
          )}
        </Alert>
      )}
      {checking ? (
        <p>Checking history…</p>
      ) : (
        past?.history_count != null && <p>{past.history_count} history records</p>
      )}
    </>
  )
}

function Account({
  connection,
  row,
  lifetime,
}: {
  connection: Connection
  row: Access
  lifetime: string
}) {
  const { busy, clock, change } = connection
  const [expanded, toggle] = useState(true)
  const orderId = useId()
  const active = !busy && !row.paused
  const exercise = !!connection.scope?.exercises?.includes(row.wallet)
  const facts = useAccount(lifetime, row, clock, active, exercise)
  const show = active && !facts.blocked
  return (
    <div className="grid @min-[56rem]:grid-cols-[minmax(0,1fr)_minmax(0,1.3fr)]">
      <div className="grid content-start gap-1.5 min-w-0 p-4 @min-[42rem]:px-7 @min-[42rem]:py-5">
        {show ? (
          <Cash
            facts={facts}
            exercise={exercise}
            orderId={orderId}
            review={() => {
              toggle(true)
              document.getElementById(orderId)?.focus()
            }}
          />
        ) : busy ? (
          <Skeleton className="h-12" />
        ) : row.paused ? (
          <p>Private readings are hidden. Resume to verify current amounts.</p>
        ) : (
          <Alert className="mb-0">
            Private readings unavailable. Checking current access. No trade can start.
          </Alert>
        )}
        <div className="border-t mt-2 pt-2 grid gap-1.5">
          <p className="flex gap-2 text-caption text-muted-foreground">
            <ShieldCheck aria-hidden className="size-4 shrink-0 mt-0.5" />
            Pausing or revoking does not cancel open orders.
          </p>
          <div className="flex flex-wrap gap-2">
            <Button
              variant="outline"
              disabled={busy}
              focusableWhenDisabled
              onClick={() => change(row.paused ? "resume" : "pause")}
            >
              {row.paused ? (
                <Play aria-hidden data-icon="inline-start" />
              ) : (
                <Pause aria-hidden data-icon="inline-start" />
              )}
              {row.paused ? "Resume reading" : "Pause reading"}
            </Button>
            <Button
              variant="ghost"
              disabled={busy}
              focusableWhenDisabled
              onClick={() => change("revoke")}
            >
              Revoke read access
            </Button>
          </div>
        </div>
        <div className="flex flex-wrap gap-x-3 items-center justify-between">
          <Collapsible className="min-w-0">
            <CollapsibleTrigger>Access details</CollapsibleTrigger>
            <CollapsibleContent className="grid gap-1">
              <p>Simulated reads only, at no cost. No trading, cancellation or withdrawals.</p>
              <Details row={row} facts={show ? facts : undefined} />
            </CollapsibleContent>
          </Collapsible>
          <p className="text-caption text-muted-foreground">
            Expires {observationTime(row.expires, "UTC")}
          </p>
        </div>
      </div>
      {show && <Exposure facts={facts} orderId={orderId} open={expanded} toggle={toggle} />}
      {show && exercise && (
        <Activity key={row.revision} facts={facts} proposalFailed={connection.proposalFailed} />
      )}
    </div>
  )
}

export function Connections({
  wallet,
  select,
}: {
  wallet: string | null
  select: (id: string | null) => void
}) {
  const connection = useConnections(wallet, select)
  const { scope, present, row, busy, failed, denied, records } = connection
  const section = useRef<HTMLDivElement>(null)
  const focused = useRef<HTMLElement | null>(null)
  useLayoutEffect(() => {
    // Restore only if this region lost the focused control during this update.
    if (focused.current && !focused.current.isConnected) {
      focused.current = null
      if (document.activeElement === document.body) section.current?.focus()
    }
  })
  const status =
    row && (row.status === "readable" && row.paused ? "Reading paused" : states[row.status])
  return (
    <div
      role="region"
      aria-label="Account permission"
      ref={section}
      tabIndex={-1}
      onFocusCapture={(e) => {
        focused.current = e.target
      }}
      onBlurCapture={(e) => {
        if (e.relatedTarget) focused.current = null
      }}
    >
      {!present ? (
        <Alert>Offline. Private values hidden until access is verified again.</Alert>
      ) : connection.rechecking ? (
        <Alert>Private readings unavailable. Checking current access. No trade can start.</Alert>
      ) : denied ? (
        <Card className="p-4 flex-row items-start gap-3 @min-[42rem]:p-6">
          <LockKeyhole className="size-5 shrink-0 text-muted-foreground" aria-hidden />
          <div className="grid gap-2 justify-items-start">
            <h2>Private access unavailable</h2>
            <p>
              This installation has no private read connection. Polymarket session keys allow
              trading.
            </p>
            <Button
              variant="outline"
              disabled={records.isFetching}
              onClick={() => records.refetch()}
            >
              Check availability
            </Button>
            <p className="text-muted-foreground">
              You can still watch public wallets without granting access. Live is off.
            </p>
            <Button
              variant="plain"
              size="plain"
              className="text-primary"
              onClick={() => document.getElementById("public-wallets")?.focus()}
            >
              View public wallets ↓
            </Button>
          </div>
        </Card>
      ) : records.error ? (
        <ReadFailure error={records.error} retry={() => records.refetch()} />
      ) : !scope ? (
        <Skeleton className="h-24" role="status" aria-label="Checking connection options" />
      ) : (
        <Card>
          <div className="flex flex-wrap items-center justify-between gap-x-5 gap-y-2 bg-background/50 border-b px-4 py-2 @min-[42rem]:px-7">
            <div className="flex flex-wrap max-w-full gap-x-2 @min-[49rem]:gap-x-6 gap-y-2 items-center justify-between @max-[49rem]:w-full @min-[49rem]:order-last">
              <span className="inline-flex items-center gap-1.5 text-caption font-medium">
                <FlaskConical aria-hidden className="size-4 text-primary" /> Simulation · Live off
              </span>
              {!!scope.accounts.length && (
                <Picker
                  accounts={scope.accounts}
                  value={row?.wallet ?? ""}
                  busy={busy}
                  choose={(id) => {
                    connection.clear()
                    select(id)
                  }}
                />
              )}
            </div>
            {row && (
              <div className="max-w-full">
                <div className="flex items-center flex-wrap gap-x-2">
                  <Wallet className="text-primary size-5" aria-hidden />
                  <h2>{row.label}</h2>
                  <span className="text-muted-foreground">
                    · {row.network} · <span>{status}</span>
                  </span>
                </div>
                <div className="w-fit max-w-full">
                  <WalletAddress compact address={row.wallet} />
                </div>
              </div>
            )}
          </div>
          <p className="sr-only" role="status">
            {busy ? "Verifying the same request" : row && row.label + " · " + status}
          </p>
          {!row ? (
            <Alert className="m-4">
              {wallet === ""
                ? "No eligible trading wallet."
                : "Selected wallet no longer listed. Private readings hidden. Choose a wallet to continue."}
            </Alert>
          ) : row.status === "readable" ? (
            <Account
              key={scope.lifetime + row.wallet + row.session}
              row={row}
              lifetime={scope.lifetime}
              connection={connection}
            />
          ) : (
            <Permission row={row} connection={connection} />
          )}
          {busy && <p className="px-4 pb-3">Checking the same connection…</p>}
          {failed && row && (
            <Alert className="m-4">
              Reply unconfirmed. The access shown above comes from a separate check. Review the
              original request before retrying.
            </Alert>
          )}
        </Card>
      )}
    </div>
  )
}
