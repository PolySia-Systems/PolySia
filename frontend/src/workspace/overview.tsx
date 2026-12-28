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

function Funds({ lifetime, row }: { lifetime: string; row: Account }) {
  const { cash, held, checking, blocked } = useOverviewFunds(lifetime, row)
  if (blocked) return <p role="alert">Access changed. Verify this account before continuing.</p>
  const value = (n: string | null | undefined, currency: string) =>
    n == null ? "Unknown" : n + " " + currency
  return (
    <div className="grid gap-1">
      <dl className="grid gap-3 grid-cols-[repeat(auto-fit,minmax(min(100%,10rem),1fr))] tabular-nums">
        <div>
          <dt>Cash</dt>
          <dd className="font-semibold">{value(cash?.balance, "pUSD")}</dd>
        </div>
        <div>
          <dt>After commitments</dt>
          <dd className="font-semibold">{value(cash?.available, "pUSD")}</dd>
        </div>
        <div>
          <dt>Reserved to buy</dt>
          <dd>{value(cash?.source?.reserved, "pUSD")}</dd>
        </div>
        <div>
          <dt>Open orders</dt>
          <dd>{cash?.orders?.length ?? "Unknown"}</dd>
        </div>
        <div>
          <dt>Position value</dt>
          <dd>{value(held?.portfolio_usdc, "USDC")}</dd>
        </div>
      </dl>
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
        {cash?.available == null
          ? "Check wallet-wide orders, holds and allowances. "
          : "Each order still needs a price and fee check. "}
        {cash?.closed_only && "Closing only."}
      </p>
    </div>
  )
}

function AccountSummary({ selected, select, open }: Selection) {
  const { scope, row, readable } = useOverviewAccounts(selected)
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
        <>
          <div className="flex flex-wrap gap-2 items-center">
            <p>
              Trading wallet <bdi>{row.wallet}</bdi> ·{" "}
              {readable ? "Read access" : row.paused ? "Paused" : "Verify access"}
            </p>
            <Button variant="outline" onClick={() => open(row.wallet)}>
              Inspect this account
            </Button>
          </div>
          {readable && <Funds key={row.session} lifetime={scope.lifetime} row={row} />}
        </>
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
}: Selection & { accounts: VisitLink; operations: VisitLink }) {
  const { record, fallback, checking, refresh } = useOverview()
  const summary = record?.snapshot
  const state = summary?.restriction ?? fallback?.state
  const item = summary?.priority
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
      {record?.pending && (
        <p role="alert" className="font-medium">
          Unresolved order · Check before acting again.{" "}
          {item && (
            <>
              {item.status} · {item.reserve} pUSD reserved for this instruction · Wallet{" "}
              <bdi>{item.wallet}</bdi> · Intent <bdi>{item.intent}</bdi>
            </>
          )}
        </p>
      )}
      {summary && summary.connections > 0 && <AccountSummary {...selection} />}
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
              · {summary.supervised} Shadow subscriptions
            </p>
          )}
          <p className="text-muted-foreground">
            {!summary?.connections && "Explore traders or open account access. "}
            Check current supervision and alerts in Operations.
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <a {...accounts}>{record?.pending ? "Inspect obligations" : "Account access"}</a>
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
