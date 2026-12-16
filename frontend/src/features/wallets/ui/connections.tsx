import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible"
import { Button } from "@/components/ui/button"
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group"
import { Card } from "@/components/ui/card"
import { Alert } from "@/components/ui/alert"
import { ReadFailure } from "@/components/controls"
import { WalletAddress } from "@/financial/identity"
import { formatDecimal } from "@/financial/decimal"
import { utc } from "@/platform/format/time"
import { useConnections, useAccount, type Access } from "../state/use-connections"

function Amounts({
  actions,
  lifetime,
  row,
  clock,
}: {
  actions: React.ReactNode
  lifetime: string
  row: Access
  clock: number
}) {
  const { blocked, cash, held, past, waiting, reading, checking } = useAccount(lifetime, row, clock)
  if (blocked)
    return (
      <>
        <Alert>Private readings unavailable. Checking current access. No trade can start.</Alert>
        {actions}
      </>
    )
  const available = cash?.available
  return (
    <div className="grid gap-4 grid-cols-2 @max-[42rem]:grid-cols-1 items-start" role="status">
      <div className="grid gap-1">
        <p>Available cash · simulated</p>
        <strong className="text-3xl tabular-nums">
          {available != null
            ? formatDecimal(available) + " pUSD"
            : waiting
              ? "Checking…"
              : "Unknown"}
        </strong>
        {cash?.source && (
          <p>
            {formatDecimal(cash.source.cash)} pUSD balance · {formatDecimal(cash.source.reserved)}{" "}
            pUSD reserved
          </p>
        )}
        {!waiting && available == null && (
          <p>Partial coverage. Wallet-wide commitments or freshness unverified.</p>
        )}
        {cash?.source && <p className="text-muted-foreground">{utc(cash.observed)}</p>}
        <p>Pausing stops reads. Open orders remain at the venue.</p>
        {actions}
      </div>
      <div className="grid gap-2">
        <h3>Open exposure</h3>
        {cash?.orders ? (
          cash.orders.length ? (
            <Collapsible>
              <CollapsibleTrigger>{cash.orders.length} open orders</CollapsibleTrigger>
              <CollapsibleContent className="grid gap-2">
                {cash.orders.map((o, index) => (
                  <p key={index}>
                    {o.side === "BUY" ? "Buy" : "Sell"} · {o.matched} of {o.original} shares filled
                    · {o.price} pUSD each · asset {o.asset}
                  </p>
                ))}
              </CollapsibleContent>
            </Collapsible>
          ) : (
            <p>No open orders</p>
          )
        ) : (
          <p>Open orders unverified</p>
        )}
        {cash?.sell_commitments &&
          Object.entries(cash.sell_commitments).map(([asset, units]) => (
            <p key={asset}>
              {units} shares committed to sell · asset {asset}
            </p>
          ))}
        <p>
          {held?.coverage === "complete"
            ? held.holdings
                .map((h) => formatDecimal(h.shares) + " shares · asset " + h.asset)
                .join(", ") || "No positions"
            : reading
              ? "Checking positions…"
              : "Positions unknown"}
        </p>
        <p>
          {held?.coverage === "complete" && (
            <span className="text-muted-foreground">{utc(held.observed)}</span>
          )}
        </p>
        <p>
          {checking
            ? "Checking history…"
            : past?.history_count == null
              ? "History missing · equity unknown. Checking again automatically."
              : past.history_count + " history records"}
        </p>
      </div>
    </div>
  )
}

export function Connections({ wallet, select }: { wallet: string; select: (id: string) => void }) {
  const { scope, clock, present, row, busy, change, failed, denied, records } =
    useConnections(wallet)
  if (!present) return <Alert>Offline. Private values hidden until access is verified again.</Alert>
  if (denied)
    return (
      <Alert>
        Private connection unavailable. No verified read-only permission for this wallet. Polymarket
        session keys can trade. Continue with public wallets without granting access.
      </Alert>
    )
  if (records.error) return <ReadFailure error={records.error} retry={() => records.refetch()} />
  if (!row || !scope)
    return (
      <p role="status">{scope ? "No eligible trading wallet." : "Checking connection options…"}</p>
    )
  const readable = row.status === "readable"
  const pending = row.status === "pending" || row.status === "revoking"
  const actions = (
    <div className="flex flex-wrap gap-2">
      {readable ? (
        <>
          <Button
            variant="outline"
            disabled={busy}
            onClick={() => change(row.paused ? "resume" : "pause")}
          >
            {row.paused ? "Resume reading" : "Pause reading"}
          </Button>
          <Button variant="outline" disabled={busy} onClick={() => change("revoke")}>
            Revoke read access
          </Button>
        </>
      ) : row.status === "changed" && row.operation ? (
        <>
          <p>
            A different session was offered. The earlier grant may still be active. Revoke it before
            reconnecting.
          </p>
          <Button variant="outline" disabled={busy} onClick={() => change("revoke")}>
            Revoke earlier access
          </Button>
        </>
      ) : pending ? (
        <Button disabled={busy} onClick={() => change("reconcile")}>
          Check original request
        </Button>
      ) : row.status === "expired" ? (
        <p>Session expired. Verify a new session before reconnecting.</p>
      ) : (
        <Button disabled={busy} onClick={() => change("connect")}>
          Allow simulated reading · {row.label}
        </Button>
      )}
    </div>
  )
  return (
    <Card className="p-5 grid gap-4 text-sm">
      <div className="flex items-center justify-between gap-3 flex-wrap">
        <div>
          <p className="text-muted-foreground">Isolated simulation · Live off</p>
          <h2>
            {row.label} · {row.paused && readable ? "Reading paused" : row.status}
          </h2>
        </div>
        <ToggleGroup
          aria-label="Trading wallet"
          value={[row.wallet]}
          disabled={busy}
          onValueChange={(keys) => {
            if (keys[0]) select(keys[0])
          }}
        >
          {scope.accounts.map((a) => (
            <ToggleGroupItem key={a.wallet} value={a.wallet}>
              {a.label}
            </ToggleGroupItem>
          ))}
        </ToggleGroup>
      </div>
      <div>
        <p>Trading wallet · {row.network}</p>
        <WalletAddress address={row.wallet} />
      </div>
      {busy ? (
        <p role="status">Checking the same connection…</p>
      ) : readable && !row.paused ? (
        <Amounts actions={actions} clock={clock} lifetime={scope.lifetime} row={row} />
      ) : pending ? (
        <Alert>
          Outcome unknown. Check the original request before acting. Closing this page does not
          cancel it.
        </Alert>
      ) : (
        <p>
          Available cash unknown.{" "}
          {row.status === "revoked" || row.paused
            ? "Orders may remain open. Manage them at the venue."
            : "No private reading active."}
        </p>
      )}
      {failed && (
        <Alert>
          Reply unconfirmed. Verify current access and the original request before continuing.
        </Alert>
      )}
      <div className="border-t pt-3 grid gap-2">
        <p>
          PolySia can only read this simulated account. No cost, orders, cancellation or
          withdrawals. Revoke here without closing positions.
        </p>
        <p>
          Signer · <bdi>{row.signer}</bdi>
        </p>
        <p className="text-muted-foreground">
          Session {row.session} · expires {utc(row.expires)}
        </p>
        {row.operation && (
          <p className="text-muted-foreground">
            Request {row.operation} · revision {row.revision}
          </p>
        )}
      </div>
      {(!readable || row.paused) && actions}
    </Card>
  )
}
