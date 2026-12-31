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
import { Checkbox } from "@/components/ui/checkbox"
import { Label } from "@/components/ui/label"
import { Card } from "@/components/ui/card"
import { InputField } from "@/components/ui/field"
import { Alert } from "@/components/ui/alert"
import { Skeleton } from "@/components/ui/skeleton"
import { TradingWallet } from "@/components/trading-wallet"
import { ReadFailure, Segments } from "@/components/controls"
import { WalletAddress } from "@/financial/identity"
import { MetricValue } from "@/financial/values"
import { formatDecimal } from "@/financial/decimal"
import { buyCeiling } from "@/domain/capacity"
import { scaled } from "@/domain/amounts"
import { utc, observationTime } from "@/platform/format/time"
import { useConnections, useAccount, useLocalName, type Access } from "../state/use-connections"
import { PermissionLayout, type AccountArea } from "./permission-layout"
import { Exposure } from "./exposure"
import { Statement, useStatementSelection, type Inventory } from "./statement"
import { Orders, receiptId } from "./orders"

type Connection = ReturnType<typeof useConnections>
type Facts = ReturnType<typeof useAccount>
function LiveConnection({ connection }: { connection: Connection }) {
  const { row, busy, ticket, canFinish, resolveSigner, prepared, notice } = connection
  const [open, show] = useState(false)
  const [mode, choose] = useState<"future" | "fixed" | "manual">("future")
  const [sales, allow] = useState(false)
  const unavailable =
    row && (row.delegation || row.paused || !["readable", "expired"].includes(row.status))
  return (
    <section aria-label="Live connection" className="grid gap-2 p-4 border-b wrap-anywhere">
      {notice && <p role="status">{notice}</p>}
      {prepared && row && (
        <>
          <strong>Signer prepared until {observationTime(prepared.expires_ms, "UTC", true)}</strong>
          <p>
            Deposit Wallet <bdi>{row.wallet}</bdi> · Owner signer <bdi>{row.signer}</bdi>
          </p>
          <p>
            {prepared.future
              ? "Eligible new leader markets"
              : prepared.manual
                ? "Manual orders"
                : "Selected markets"}{" "}
            · {prepared.maximum} pUSD including up to {prepared.fees} in fees · {prepared.per_order}{" "}
            per order · {prepared.entries} entries.
          </p>
          <p>
            Check active mandates in Orders. Closing the browser or signing out leaves approved
            copying running until its deadline.
          </p>
        </>
      )}
      {ticket ? (
        <div className="grid gap-2">
          {canFinish ? (
            <p role="status">
              Choose Connect wallet in your private Windows launcher. Enter the owner key there
              once. When it confirms, finish here by{" "}
              {observationTime(ticket.expires_ms, "UTC", true)}.
            </p>
          ) : (
            <Alert>Request expired or wallet changed. Cancel and check the intended account.</Alert>
          )}
          <div className="flex flex-wrap gap-2">
            <Button disabled={busy || !canFinish} onClick={() => void resolveSigner(false)}>
              Finish connection
            </Button>
            <Button disabled={busy} variant="outline" onClick={() => void resolveSigner(true)}>
              Cancel request
            </Button>
          </div>
        </div>
      ) : unavailable ? (
        <p>
          Live requires direct owner access. Check this wallet and resume read access or select an
          eligible Deposit Wallet.
        </p>
      ) : (
        <>
          <Button
            className="justify-self-start"
            variant={prepared ? "outline" : "default"}
            aria-expanded={open}
            disabled={busy}
            onClick={() => show(!open)}
          >
            {open
              ? "Close connection settings"
              : prepared
                ? "Renew Live connection"
                : "Connect for Live"}
          </Button>
          {open && (
            <form
              className="grid gap-3 max-w-2xl"
              onSubmit={(event) => {
                event.preventDefault()
                const form = new FormData(event.currentTarget)
                const read = (name: string) => String(form.get(name) ?? "").trim()
                const wallet = row?.wallet ?? read("expected-wallet").toLowerCase()
                const limits = {
                  maximum: read("session-cap"),
                  fees: read("session-fees"),
                  per_order: read("per-order"),
                  entries: Number(read("entries")),
                  minutes: Number(read("minutes")),
                  reductions: sales,
                }
                void connection.requestSigner(
                  mode === "future"
                    ? {
                        ...limits,
                        wallet: wallet || null,
                        future: true,
                        automatic: true,
                        manual: false,
                      }
                    : {
                        ...limits,
                        wallet,
                        automatic: mode === "fixed",
                        manual: mode === "manual",
                        asset: read("asset"),
                        slug: read("slug"),
                        outcome: read("outcome") === "1" ? 0 : 1,
                      }
                )
              }}
            >
              <p>
                Use the private key for the owner of an existing Polymarket Deposit Wallet only in
                the Windows launcher. This creates no venue permissions and moves no funds.
              </p>
              {row ? (
                <p>
                  Reconnect <bdi>{row.wallet}</bdi> with signer <bdi>{row.signer}</bdi>. This ends
                  the previous session. Resolve outstanding orders first. Copying needs a fresh
                  review.
                </p>
              ) : (
                <InputField
                  name="expected-wallet"
                  label={
                    mode === "future" ? "Expected Deposit Wallet · optional" : "Deposit Wallet"
                  }
                  required={mode !== "future"}
                  pattern="0x[0-9a-fA-F]{40}"
                />
              )}
              <Segments
                label="Signing scope"
                value={mode}
                options={{
                  future: "New eligible markets",
                  fixed: "Fixed market",
                  manual: "Manual only",
                }}
                onChange={choose}
              />
              {mode !== "future" && (
                <div className="grid gap-2">
                  <InputField name="slug" label="Market slug" required maxLength={160} />
                  <InputField
                    name="outcome"
                    type="number"
                    label="Outcome number"
                    min={1}
                    max={2}
                    required
                  />
                  <InputField
                    name="asset"
                    label="Outcome token ID"
                    required
                    inputMode="numeric"
                    pattern="[0-9]+"
                  />
                </div>
              )}
              <div className="grid gap-3 @min-[38rem]:grid-cols-2">
                <InputField
                  name="session-cap"
                  label="Total including fees · pUSD"
                  inputMode="decimal"
                  required
                />
                <InputField
                  name="session-fees"
                  label="Fee ceiling · pUSD"
                  inputMode="decimal"
                  required
                />
                <InputField
                  name="per-order"
                  label="Per order · pUSD"
                  inputMode="decimal"
                  required
                />
                <InputField
                  name="entries"
                  label="Maximum entries"
                  type="number"
                  min={1}
                  max={128}
                  required
                />
                <InputField
                  name="minutes"
                  label="Signing time · minutes"
                  type="number"
                  min={1}
                  max={1440}
                  required
                  description="Read access lasts for this duration rounded up to whole hours."
                />
              </div>
              <Label className="min-h-target">
                <Checkbox checked={sales} onCheckedChange={allow} />
                Include sales of settled purchases within these limits
              </Label>
              <p>
                Signing limits authorize zero spending. Review the resolved wallet and confirm the
                exact strategy or manual permission in Builder.
              </p>
              <Button className="justify-self-start" disabled={busy} type="submit">
                Request launcher connection
              </Button>
            </form>
          )}
        </>
      )}
    </section>
  )
}

function ExistingAccount({ connection, adding }: { connection: Connection; adding: boolean }) {
  const { row, busy, enroll, issue } = connection
  const [form, show] = useState<"add" | "replace" | "session" | null>(adding ? "add" : null)
  const [remove, confirm] = useState(false)
  const [managing, manage] = useState(false)
  const expanded = !row || row.status !== "readable" || managing || !!form || remove
  return (
    <section className="grid gap-2 px-4 py-1 border-b">
      {row?.status === "readable" && !form && !remove && (
        <Button
          variant="ghost"
          className="justify-self-start text-primary"
          aria-expanded={expanded}
          onClick={() => manage(!managing)}
        >
          {managing ? "Close account management" : "Manage accounts"}
        </Button>
      )}
      {expanded && (
        <div className="flex flex-wrap gap-2">
          <Button variant={row ? "outline" : "default"} disabled={busy} onClick={() => show("add")}>
            Add Polymarket account
          </Button>
          {row && (
            <>
              {row.status === "readable" && !row.delegation && !row.paused && (
                <Button variant="outline" disabled={busy} onClick={() => show("session")}>
                  Use an existing session key
                </Button>
              )}
              <Button variant="outline" disabled={busy} onClick={() => show("replace")}>
                {row.status === "readable" ? "Replace access" : "Reconnect"} · {row.label}
              </Button>
              <Button variant="ghost" disabled={busy} onClick={() => confirm(true)}>
                Remove from PolySia
              </Button>
            </>
          )}
        </div>
      )}
      {row && remove && (
        <div className="grid gap-2">
          <p>
            Remove {row.label} and local access? Download any needed activity period before removal.
            This clears private readings and their local history. Reconnection can leave coverage
            gaps. Financial records stay for recovery. Open orders may still fill. Your Polymarket
            account, upstream permissions and other installations are unchanged. If this account has
            an active isolated mandate, review Stop account in Account orders before removal.
          </p>
          <div className="flex flex-wrap gap-2">
            <Button variant="outline" onClick={() => confirm(false)}>
              Keep account
            </Button>
            <Button
              disabled={busy}
              onClick={() => {
                confirm(false)
                void connection.change("remove")
              }}
            >
              Confirm removal
            </Button>
          </div>
        </div>
      )}
      {form && (
        <form
          key={form}
          className="grid gap-3 max-w-xl"
          onSubmit={(event) => {
            event.preventDefault()
            const input = event.currentTarget.elements.namedItem("signer") as HTMLInputElement
            const key = input.value.trim()
            input.value = ""
            show(null)
            const duration = event.currentTarget.elements.namedItem(
              "hours"
            ) as HTMLInputElement | null
            void enroll(key, form !== "add", form === "session", duration?.valueAsNumber ?? 1)
          }}
        >
          <h3>
            {form === "session"
              ? "Use a session for " + row?.label
              : form === "replace"
                ? "Verify new access for " + row?.label
                : "Connect an existing Deposit Wallet"}
          </h3>
          {form === "session" ? (
            <p>
              A session key can trade. Only use an existing CLOB or ALL session for this wallet.
              This replaces local account reads. Owner API credentials remain in memory solely to
              verify the session registry before and after each read. Disconnect clears both.
              Earlier provider access stays in effect. Trade history may be limited to this signer.
            </p>
          ) : (
            <p>
              A delegated key requires a verified owner connection first. For owner access, use the
              original signer for this Deposit Wallet.
            </p>
          )}
          <p>
            This key controls funds. Use only your private installation. PolySia derives existing
            API credentials and reads your account. It cannot place orders here. The original key is
            discarded. Local reads end after one hour by default or on app restart.
          </p>
          {form !== "session" && (
            <InputField
              label="Read access in hours"
              name="hours"
              type="number"
              min={1}
              max={24}
              step={1}
              required
              defaultValue={1}
              description="Choose 1 to 24 hours in memory. Disconnect at any time. No automatic renewal or order permission."
            />
          )}
          <Collapsible>
            <CollapsibleTrigger>Which key do I need?</CollapsibleTrigger>
            <CollapsibleContent>
              Use the owner signer for the intended wallet. A public address, API key or session key
              cannot prove ownership. The{" "}
              <a
                className="underline"
                target="_blank"
                rel="noreferrer"
                href="https://help.polymarket.com/en/articles/13364258-how-do-i-export-my-key"
              >
                Polymarket export guide
              </a>{" "}
              covers email sign-in. Verify the signer before use. Never share it in chat or support.
            </CollapsibleContent>
          </Collapsible>
          <InputField
            name="signer"
            type="password"
            autoComplete="off"
            spellCheck={false}
            required
            pattern="(0x)?[0-9a-fA-F]{64}"
            label={
              form === "session"
                ? "Polymarket session private key"
                : "Polymarket account private key"
            }
          />
          <div className="flex gap-2">
            <Button type="submit" disabled={busy}>
              {form === "add" ? "Connect account" : "Verify and replace access"}
            </Button>
            <Button type="button" variant="outline" onClick={() => show(null)}>
              Cancel
            </Button>
          </div>
        </form>
      )}
      {issue && <Alert>{issue}</Alert>}
      {connection.duplicate && row && (
        <p role="status">
          {row.label} is already listed. No access changed. Check the selected wallet, then use{" "}
          {row.status === "readable" ? "Replace access" : "Reconnect"} to verify new access.
        </p>
      )}
    </section>
  )
}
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
      <p>Local access · Expires · {utc(row.expires)}</p>
      {row.delegation && row.upstream_expiry && (
        <p>
          Provider session · {row.delegation} · expires {utc(row.upstream_expiry)}. No local trading
          mandate. A pause leaves this grant in place.
        </p>
      )}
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
  hasOrders,
  orderId,
  review,
}: {
  facts: Facts
  hasOrders: boolean
  orderId: string
  review: () => void
}) {
  const { cash, held, past, waiting, checking, reading } = facts
  const buys = cash?.orders?.filter((order) => order.side === "BUY").length
  const sells = cash?.orders?.filter((order) => order.side === "SELL").length
  const available = cash?.order_limits?.available ?? cash?.available
  const digits = formatDecimal(available ?? null).length
  const large =
    cash?.source &&
    [cash.source.cash, cash.source.reserved].some((v) => formatDecimal(v).length > 12)
  const missing = !waiting && available == null
  const historyMissing = !checking && past?.history_count == null
  const positionsMissing = !reading && !held
  const valuationMissing = held?.positions && held.portfolio_usdc == null
  const summary = useRef<HTMLParagraphElement>(null)
  const retryFocus = useRef(false)
  useLayoutEffect(() => {
    if (!historyMissing && retryFocus.current) {
      retryFocus.current = false
      if (document.activeElement === document.body) summary.current?.focus()
    }
  }, [historyMissing])
  return (
    <>
      <div className="contents @max-[42rem]:order-first @max-[42rem]:flex @max-[42rem]:flex-wrap @max-[42rem]:gap-x-2 @max-[42rem]:items-baseline">
        <div className="flex flex-wrap gap-1 items-baseline justify-between @max-[30rem]:contents">
          <h3 className="text-base @max-[42rem]:order-first">
            {cash?.order_limits
              ? "Cash after commitments"
              : cash?.closed_only !== undefined
                ? "After open orders"
                : "Available cash"}
          </h3>
          {cash?.source && (
            <span className="text-caption text-muted-foreground">
              Observed {utc(cash.observed)}
            </span>
          )}
          <Button
            variant="outline"
            disabled={waiting || facts.refreshingFunds}
            focusableWhenDisabled
            aria-describedby={missing ? orderId + "-cash-warning" : undefined}
            onClick={facts.retryFunds}
          >
            {waiting || facts.refreshingFunds ? "Checking funds…" : "Check funds"}
          </Button>
        </div>
        {waiting ? (
          <Skeleton className="h-10 w-36 max-w-full" role="status" aria-label="Checking cash" />
        ) : available == null ? (
          <strong data-entry-end="" className="text-2xl @max-[42rem]:order-first">
            Unknown
          </strong>
        ) : (
          <div
            data-entry-end=""
            className="font-semibold tabular-nums leading-tight @max-[42rem]:order-first @max-[30rem]:[&>span]:text-base"
            aria-label={
              cash?.order_limits ? "Cash after commitments in pUSD" : "Available cash in pUSD"
            }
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
      </div>
      {cash?.closed_only !== undefined && <p>Next buy ceiling · {buyCeiling(cash.order_limits)}</p>}
      {cash?.coverage_hold && (
        <p className="text-caption">
          {cash.coverage_hold === "multiple_keys"
            ? "Multiple API keys detected. This connection cannot verify all open orders. Trading is held."
            : cash.coverage_hold === "approvals"
              ? "Buy approval is incomplete. Sales require separate approval for the outcome shares."
              : "Open orders could not be verified. Refresh the account before trading."}
        </p>
      )}
      {held?.portfolio_usdc != null && (
        <p>
          Provider position value · {held.portfolio_usdc} USDC. Inactive markets or combinations may
          be missing. Full equity is unverified.
        </p>
      )}
      {cash?.closed_only === null && <p>Trading restrictions unavailable. Trading is off.</p>}
      {cash?.closed_only === false && cash.coverage === "complete" && available != null && (
        <p className="text-caption">
          Owner balance after open buys{cash.order_limits ? " and local commitments" : ""}. Fees,
          restrictions and order approval still apply.
        </p>
      )}
      {cash?.closed_only != null && (
        <p className="text-caption">
          {cash.closed_only
            ? "Account limited to closing positions."
            : "No close-only restriction reported."}
        </p>
      )}
      {cash && !cash.source && cash.balance !== null && (
        <p>
          Cash <MetricValue kind="amount" value={cash.balance} /> pUSD · {utc(cash.observed)}.
          Wallet-wide orders unavailable. Commitments unknown. Trading is off. Refresh this account
          to check all open orders together.
        </p>
      )}
      {cash?.source && (
        <dl
          className={
            large
              ? "grid gap-2 mt-2"
              : "grid grid-cols-2 gap-3 mt-2 @max-[20rem]:gap-2 @max-[16rem]:grid-cols-1"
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
        {!hasOrders && <span>New buys disabled.</span>}
      </p>
      {!!cash?.orders?.length && (
        <Button variant="secondary" id={orderId + "-risk"} onClick={review}>
          Review open orders
        </Button>
      )}
      {(missing || historyMissing || positionsMissing || valuationMissing) && (
        <Alert
          role="group"
          className="mt-1 mb-0 items-center flex-wrap px-3 py-2 gap-2 @max-[42rem]:order-first @max-[20rem]:px-2 @max-[20rem]:gap-1"
        >
          <CircleAlert aria-hidden />
          <div
            role="status"
            id={orderId + "-cash-warning"}
            className="grid gap-1 flex-1 min-w-[min(100%,8rem)] @max-[20rem]:min-w-[min(100%,7rem)]"
          >
            <strong>{missing ? "Available cash unknown" : "Equity unknown"}</strong>
            {missing && (
              <p>
                {cash?.source && cash.closed_only !== undefined
                  ? "Fees and commitments need verification."
                  : "Funds or wallet-wide orders are unverified. A reported reserve cannot establish availability."}
              </p>
            )}
            {positionsMissing && <p>Positions unknown.</p>}
            {valuationMissing && <p>Portfolio value unavailable.</p>}
            {historyMissing && <p>History missing. {missing && "Equity unknown."}</p>}
          </div>
          <div className="grid gap-1">
            {(positionsMissing || valuationMissing) && (
              <Button
                variant="outline"
                disabled={facts.refreshingPositions}
                focusableWhenDisabled
                onClick={facts.retryPositions}
              >
                Check positions
              </Button>
            )}
            {historyMissing && (
              <Button
                variant="outline"
                type="button"
                disabled={facts.refreshingHistory}
                focusableWhenDisabled
                onClick={() => {
                  retryFocus.current = true
                  void facts.retryHistory()
                }}
                onBlur={(e) => {
                  if (e.relatedTarget) retryFocus.current = false
                }}
              >
                {facts.refreshingHistory ? "Checking history…" : "Retry history"}
              </Button>
            )}
          </div>
        </Alert>
      )}
      <p
        role="status"
        tabIndex={-1}
        ref={summary}
        className="empty:hidden focus-visible:outline-2 focus-visible:outline-ring"
      >
        {checking
          ? "Checking history…"
          : past?.history_count != null && past.history_count + " history records"}
      </p>
    </>
  )
}

function LocalName({ row, connection }: { row: Access; connection: Connection }) {
  const [name, edit] = useState(row.label)
  const text = useLocalName()
  return (
    <div className="grid gap-1">
      <InputField
        name="account-name"
        label="Local account name"
        value={name}
        autoComplete="off"
        disabled={connection.busy}
        {...text.field(edit)}
      />
      {text.warning && <p role="alert">{text.warning}</p>}
      <Button
        variant="outline"
        disabled={
          connection.busy ||
          !!text.warning ||
          !name.trim() ||
          name.trim().length > 80 ||
          name.trim() === row.label
        }
        onClick={() => void connection.change("rename", name.trim())}
      >
        Save local name
      </Button>
      <p>Only this installation uses the name. Check the full wallet before acting.</p>
    </div>
  )
}

function ReadControls({ connection, row }: { connection: Connection; row: Access }) {
  const { busy, change } = connection
  const provider = connection.scope?.mode === "provider"
  return (
    <div className="grid min-w-0 max-w-full gap-0.5 @max-[30rem]:col-span-full">
      <p className="flex gap-2 text-caption text-muted-foreground leading-tight">
        <ShieldCheck aria-hidden className="size-4 shrink-0 mt-0.5" />
        Orders can still fill after access stops.
      </p>
      <div className="flex flex-wrap gap-2 @max-[30rem]:grid @max-[30rem]:grid-cols-2 @max-[30rem]:gap-1 @max-[13rem]:grid-cols-1">
        <Button
          variant="outline"
          className="@max-[30rem]:px-1 @max-[30rem]:py-0 @max-[30rem]:min-h-[44px] @max-[30rem]:leading-tight @max-[22rem]:[&_svg]:hidden"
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
          className="@max-[30rem]:px-1 @max-[30rem]:py-0 @max-[30rem]:min-h-[44px] @max-[30rem]:leading-tight @max-[22rem]:[&_svg]:hidden"
          disabled={busy}
          focusableWhenDisabled
          onClick={() => change(provider ? "disconnect" : "revoke")}
        >
          {provider ? "Disconnect" : "Revoke read access"}
        </Button>
      </div>
    </div>
  )
}

type AccountProps = {
  connection: Connection
  row: Access
  lifetime: string
}

function Account(props: AccountProps) {
  const { row } = props
  // Only the disclosure preference survives a new revision of this session.
  const [expanded, toggle] = useState(true)
  return (
    <AccountReading
      key={JSON.stringify([row.operation, row.expires, row.revision])}
      {...props}
      expanded={expanded}
      toggle={toggle}
    />
  )
}

function AccountReading({
  connection,
  row,
  lifetime,
  expanded,
  toggle,
}: AccountProps & { expanded: boolean; toggle: (open: boolean) => void }) {
  const { busy } = connection
  const [area, navigate] = useState<AccountArea>("overview")
  const focusAfterNavigation = useRef<string | null>(null)
  const orderId = useId()
  const inspect = useRef<(view: Inventory) => void>(null)
  const active = !busy && !row.paused
  const hasOrders = !!connection.scope?.order_reviews?.includes(row.wallet)
  const provider = connection.scope?.mode === "provider"
  const facts = useAccount(lifetime, row, active, connection)
  const show = active && !facts.blocked
  const selection = useStatementSelection(
    show && provider ? facts.past?.activity_window?.through : undefined
  )
  const overview = area === "overview"
  const compact = show && provider && !overview && area !== "orders"
  const cash = facts.cash
  const available = cash?.order_limits?.available ?? cash?.available
  function select(next: AccountArea) {
    navigate(next)
    if (next === "orders") toggle(true)
    if (next === "positions" || next === "activity")
      inspect.current?.(next === "positions" ? selection.position : "activity")
  }
  useLayoutEffect(() => {
    const id = focusAfterNavigation.current
    focusAfterNavigation.current = null
    if (id && show) document.getElementById(id)?.focus()
  }, [area, expanded, show])
  function reviewOrders() {
    if (expanded && (!provider || area === "orders")) {
      document.getElementById(orderId)?.focus()
      return
    }
    focusAfterNavigation.current = orderId
    toggle(true)
    if (provider) navigate("orders")
  }
  return (
    <PermissionLayout
      compact={compact}
      navigation={
        show &&
        provider && (
          <div className="min-w-0 border-b px-3 py-1 @min-[56rem]:col-span-2 @min-[42rem]:px-4 @max-[42rem]:order-1">
            <Segments<AccountArea>
              label="Account sections"
              value={area}
              onChange={select}
              className="w-full justify-start gap-x-3 bg-transparent p-0 @max-[38rem]:gap-x-1"
              itemClassName="flex-none px-2 rounded-none border-b-2 border-transparent data-pressed:border-primary data-pressed:shadow-none data-pressed:bg-transparent @max-[38rem]:flex-auto"
              options={{
                overview: "Overview",
                positions: "Positions",
                orders: "Orders",
                activity: "Activity",
                ...(facts.grant ? { reports: "Financial reports" } : {}),
              }}
            />
          </div>
        )
      }
      cash={
        compact ? (
          <div className="flex flex-wrap gap-x-5 gap-y-1 px-4 py-2 items-center text-sm border-b">
            <span>
              {cash?.order_limits ? "Cash after commitments" : "Available cash"}{" "}
              <strong
                role="group"
                aria-label={
                  cash?.order_limits ? "Cash after commitments in pUSD" : "Available cash in pUSD"
                }
              >
                {available == null ? (
                  "Unknown"
                ) : (
                  <>
                    <MetricValue kind="amount" value={available} /> pUSD
                  </>
                )}
              </strong>
            </span>
            <span>
              {cash?.coverage === "complete" ? "Reserved to buy" : "Reported reserve"}{" "}
              {cash?.source ? (
                <>
                  <MetricValue kind="amount" value={cash.source.reserved} /> pUSD
                </>
              ) : (
                "Unknown"
              )}
            </span>
            {!hasOrders && <span>New buys disabled.</span>}
            {!cash?.orders ? (
              <strong className="text-warning">Open orders unverified</strong>
            ) : (
              cash.orders.length > 0 && (
                <Button variant="outline" onClick={reviewOrders}>
                  {cash.orders.length} open {cash.orders.length === 1 ? "order" : "orders"} may
                  still fill
                </Button>
              )
            )}
            {available == null && (
              <Button variant="outline" disabled={facts.refreshingFunds} onClick={facts.retryFunds}>
                Check funds
              </Button>
            )}
            {facts.held?.portfolio_usdc == null && (
              <span className="text-warning">Equity unknown</span>
            )}
          </div>
        ) : (
          <div className="grid content-start gap-1 min-w-0 py-2 px-3 @min-[42rem]:px-4 @max-[30rem]:px-1 @max-[30rem]:py-1">
            {show ? (
              <Cash facts={facts} hasOrders={hasOrders} orderId={orderId} review={reviewOrders} />
            ) : busy ? (
              <Skeleton className="h-12" />
            ) : row.paused ? (
              <p>Private readings are hidden. Resume to verify current amounts.</p>
            ) : (
              <Alert className="mb-0">
                Private readings unavailable. Checking current access. No trade can start.
                <Button variant="outline" onClick={facts.retryAccess}>
                  Check access again
                </Button>
              </Alert>
            )}
            <div className="flex flex-wrap gap-x-3 items-center justify-between">
              <Collapsible className="min-w-0">
                <CollapsibleTrigger>Access details</CollapsibleTrigger>
                <CollapsibleContent className="grid gap-1">
                  <p>
                    {provider
                      ? row.delegation
                        ? "Existing session access. Verify revocation, open orders and completion at Polymarket."
                        : "Existing owner access. Local expiry does not revoke the provider grant."
                      : "Simulated reads only, at no cost. No trading, cancellation or withdrawals."}
                  </p>
                  {show && facts.cash?.allowances && (
                    <p>
                      Polymarket reported {facts.cash.allowances.reported} of 4 pUSD allowances.{" "}
                      {facts.cash.balance !== null && scaled(facts.cash.balance) > 0n && (
                        <>{facts.cash.allowances.covering_cash} cover the full cash balance. </>
                      )}
                      An allowance alone cannot establish buying power. Verify fees, settlement and
                      outcome-token permissions at Polymarket.
                    </p>
                  )}
                  <Details row={row} facts={show ? facts : undefined} />
                  {provider && <LocalName key={row.revision} row={row} connection={connection} />}
                </CollapsibleContent>
              </Collapsible>
              <p className="text-caption text-muted-foreground">
                Expires {observationTime(row.expires, "UTC")}
              </p>
            </div>
          </div>
        )
      }
      exposure={
        show &&
        !compact && (
          <Exposure
            ordersOnly={area === "orders"}
            inspect={
              provider
                ? (v) => {
                    navigate("positions")
                    inspect.current?.(v)
                    focusAfterNavigation.current = orderId + "-statement"
                  }
                : undefined
            }
            facts={facts}
            orderId={orderId}
            open={expanded}
            toggle={toggle}
          />
        )
      }
      decisions={
        <>
          {show && provider && (
            <Statement
              selection={selection}
              facts={facts}
              ref={inspect}
              area={area}
              navigate={navigate}
              label={row.label}
              headingId={orderId + "-statement"}
            />
          )}
          {show && hasOrders && (
            <Orders
              key={row.wallet + row.session + row.revision}
              subject={{
                wallet: row.wallet,
                session: row.session,
                revision: row.revision,
                lifetime,
              }}
            />
          )}
        </>
      }
    />
  )
}

function ReceiptLink({ wallet, intent }: { wallet: string; intent: string }) {
  const [unavailable, setUnavailable] = useState(false)
  function inspect() {
    const receipt = document.getElementById(receiptId(wallet, intent))
    setUnavailable(!receipt)
    if (!receipt) return
    receipt.focus({ preventScroll: true })
    receipt.scrollIntoView({ block: "start" })
  }
  return (
    <>
      <Button variant="outline" className="mt-1" onClick={inspect}>
        View order receipt
      </Button>
      {unavailable && <p role="status">Receipt unavailable. Check account access and try again.</p>}
    </>
  )
}

export function Connections({
  priorityIntent,
  wallet,
  select,
  adding,
}: {
  priorityIntent?: string
  wallet: string | null
  select: (id: string | null) => void
  adding: boolean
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
    row &&
    (row.status === "readable" && row.paused
      ? "Reading paused"
      : scope?.mode === "provider" && row.status === "revoked"
        ? "Disconnected from this installation"
        : states[row.status])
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
      ) : denied ? (
        <Card className="p-4 flex-row items-start gap-3 shadow-none bg-surface">
          <LockKeyhole className="size-5 shrink-0 text-muted-foreground" aria-hidden />
          <div className="grid gap-x-6 gap-y-1 justify-items-start items-center @min-[49rem]:grid-cols-[minmax(0,1fr)_auto]">
            <h2 className="text-base col-span-full">Private access unavailable</h2>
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
              You can still watch public wallets without granting access.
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
        <Card className="border-x-0 rounded-none shadow-none">
          {priorityIntent && !scope.outstanding?.some((o) => o.intent === priorityIntent) && (
            <Alert>
              The original instruction is no longer in this list. Check the original receipt before
              acting again.
            </Alert>
          )}
          {!!scope.outstanding?.length && (
            <Alert className="m-4">
              <div className="grid gap-2 min-w-0 wrap-anywhere">
                <h2>Unresolved orders across accounts</h2>
                <p>
                  Changing or removing access does not cancel these orders. Check each original
                  wallet at Polymarket before acting again. Keep the intent ID for recovery.
                </p>
                <ul className="grid gap-2">
                  {scope.outstanding.map((order) => (
                    <li
                      key={order.intent}
                      aria-current={priorityIntent === order.intent ? "true" : undefined}
                    >
                      {priorityIntent === order.intent && <h3>Instruction selected in overview</h3>}
                      <strong>
                        {order.status === "uncertain"
                          ? "Order status unknown. It may still fill."
                          : order.status}
                      </strong>
                      <div>
                        Wallet <code>{order.wallet}</code> ·{" "}
                        {order.sale_shares
                          ? order.sale_shares + " shares in sale"
                          : order.reserve + " pUSD reserved"}
                      </div>
                      <div>
                        Intent <code>{order.intent}</code>
                      </div>
                      {row?.wallet === order.wallet &&
                        row.status === "readable" &&
                        !row.paused &&
                        !busy &&
                        scope.order_reviews?.includes(row.wallet) && (
                          <ReceiptLink wallet={row.wallet} intent={order.intent} />
                        )}
                    </li>
                  ))}
                </ul>
                {scope.more_outstanding && <p>Additional records require operator review.</p>}
                <a
                  className="underline"
                  target="_blank"
                  rel="noreferrer"
                  href="https://polymarket.com/portfolio"
                >
                  Check the original account at Polymarket
                </a>
              </div>
            </Alert>
          )}
          {failed && !busy && row && (
            <Alert className="m-4">
              Reply unconfirmed. Verify the current access and any outstanding orders before
              retrying. If removal was blocked, check for an active isolated mandate in Account
              orders. Stopping a mandate does not cancel earlier orders.
            </Alert>
          )}
          {scope.mode === "provider" && (!row || adding) && (
            <p className="px-4 py-2 text-sm">
              {scope.execution === "live"
                ? "Connect for Live prepares signing and account reads together. Read-only access is optional."
                : scope.execution === "isolated"
                  ? "Isolated profile · Connect a test Deposit Wallet, then review a test permission in Builder. Live is off."
                  : scope.execution === "unavailable"
                    ? "Order service unavailable. Connect an existing Deposit Wallet for read access and check Operations."
                    : "Live unavailable. Check the verified installation in Operations. Private reading is independent."}
            </p>
          )}
          {scope.mode === "provider" && (scope.execution === "live" || connection.ticket) && (
            <LiveConnection key={row?.session ?? "new-live"} connection={connection} />
          )}
          {scope.mode === "provider" && !connection.ticket && (
            <ExistingAccount
              key={row?.session ?? "add"}
              connection={connection}
              adding={adding && !wallet && scope.execution !== "live"}
            />
          )}
          <div
            data-entry-decision={
              row?.status === "readable" && !row.paused && !scope.outstanding?.length && !failed
                ? "account"
                : "normal"
            }
            className="flex flex-wrap items-center justify-between gap-x-2 gap-y-1 bg-muted border-b px-3 py-1 @min-[42rem]:px-4 @min-[49rem]:has-[h2]:grid @min-[49rem]:grid-cols-[minmax(0,1.3fr)_minmax(0,1.2fr)_minmax(0,0.8fr)] @max-[30rem]:grid @max-[30rem]:px-1 @max-[30rem]:gap-1 @min-[17rem]:@max-[30rem]:grid-cols-2"
          >
            <div className="flex flex-wrap min-w-0 max-w-full gap-x-2 @min-[49rem]:gap-x-3 gap-y-1 items-center justify-between @max-[49rem]:w-full @min-[49rem]:order-last">
              <span className="inline-flex items-center gap-1.5 text-caption font-medium">
                <FlaskConical aria-hidden className="size-4 text-primary" />{" "}
                {scope.mode !== "provider"
                  ? "Simulation · Live off"
                  : scope.execution === "live"
                    ? "Polymarket · Live available · Check each account"
                    : scope.execution === "unavailable"
                      ? "Live held · Check worker in Operations"
                      : "Polymarket · Trading off"}
              </span>
              {!!scope.accounts.length && (
                <TradingWallet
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
              <div className="min-w-0 max-w-full @min-[32rem]:@max-[49rem]:flex-1 @max-[30rem]:[&_h2]:leading-tight @max-[30rem]:[&_span]:leading-tight">
                <div className="flex items-center flex-wrap gap-x-2">
                  <Wallet className="text-primary size-5" aria-hidden />
                  <h2 className="text-base">{row.label}</h2>
                  <span className="text-muted-foreground text-caption">
                    · {row.network} · <span className="font-medium text-body">{status}</span>
                  </span>
                </div>
                <div className="w-fit max-w-full @max-[30rem]:[&_code]:leading-none @max-[30rem]:[&_bdi]:leading-none @max-[30rem]:[&_button]:min-h-[44px] @max-[30rem]:[&_button]:min-w-[44px] @max-[30rem]:[&_button]:size-[44px]">
                  <WalletAddress compact address={row.wallet} />
                </div>
              </div>
            )}
            {row?.status === "readable" && <ReadControls connection={connection} row={row} />}
          </div>
          <p className="sr-only" role="status">
            {busy ? "Verifying the same request" : row && row.label + " · " + status}
          </p>
          {!row ? (
            <Alert className="m-4">
              {scope.mode === "provider"
                ? scope.accounts.length
                  ? "Choose an account to see its private readings."
                  : "No connected accounts. Public research is available."
                : wallet === ""
                  ? "No eligible trading wallet."
                  : "Selected wallet no longer listed. Private readings hidden. Choose a wallet to continue."}
            </Alert>
          ) : row.status === "readable" ? (
            <Account
              key={JSON.stringify([scope.lifetime, row.wallet, row.session, row.signer])}
              row={row}
              lifetime={scope.lifetime}
              connection={connection}
            />
          ) : scope.mode === "provider" ? (
            <Alert>
              Local access ended.{" "}
              {row.status === "expired" &&
                "Private readings expire at the selected deadline or when the app restarts. Leader coverage during the interruption is unknown, even if there are no orders. Check orders and review a new permission in Builder after reconnecting. "}
              Provider permissions are unverified. Orders may still fill. Check Polymarket or
              reconnect to verify the current account.
            </Alert>
          ) : (
            <Permission row={row} connection={connection} />
          )}
          {busy && <p className="px-4 pb-3">Checking the same connection…</p>}
        </Card>
      )}
    </div>
  )
}
