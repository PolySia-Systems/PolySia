import { Button } from "@/components/ui/button"
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group"
import { Card } from "@/components/ui/card"
import { Alert } from "@/components/ui/alert"
import { ReadFailure } from "@/components/controls"
import { WalletAddress } from "@/financial/identity"
import { formatDecimal } from "@/financial/decimal"
import { utc } from "@/platform/format/time"
import { useConnections, useSection, type Access } from "../state/use-connections"

function Amounts({ lifetime, row }: { lifetime: string; row: Access }) {
  const funds = useSection(lifetime, row, "funds")
  const positions = useSection(lifetime, row, "positions")
  const history = useSection(lifetime, row, "history")
  if ([funds, positions, history].some((r) => r.error))
    return <Alert>Private readings unavailable. Checking current access. No trade can start.</Alert>
  const cash = funds.data
  const available = cash?.available
  const held = positions.data
  return (
    <div className="grid gap-4 grid-cols-2 @max-[42rem]:grid-cols-1 items-start" role="status">
      <div className="grid gap-1">
        <p>Available cash · simulated</p>
        <strong className="text-3xl tabular-nums">
          {available != null
            ? formatDecimal(available) + " pUSD"
            : funds.isPending
              ? "Checking…"
              : "Unknown"}
        </strong>
        {cash?.source && (
          <p>
            {formatDecimal(cash.source.cash)} pUSD balance · {formatDecimal(cash.source.reserved)}{" "}
            pUSD reserved
          </p>
        )}
        {cash && cash.coverage !== "complete" && (
          <p>Partial coverage. Wallet-wide commitments or freshness unverified.</p>
        )}
        {cash?.source && <p className="text-muted-foreground">{utc(cash.observed)}</p>}
      </div>
      <div className="grid gap-2">
        <h3>Open exposure</h3>
        <p>
          {held?.coverage === "complete"
            ? held.holdings
                .map((h) => formatDecimal(h.shares) + " shares · asset " + h.asset)
                .join(", ") || "No positions"
            : positions.isPending
              ? "Checking positions…"
              : "Positions unknown"}
        </p>
        <p>
          {history.isPending
            ? "Checking history…"
            : history.data?.history_count == null
              ? "History missing · equity unknown. Checking again automatically."
              : history.data.history_count + " history records"}
        </p>
      </div>
    </div>
  )
}

export function Connections() {
  const { scope, row, select, busy, change, failed, denied, records } = useConnections()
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
        <Amounts lifetime={scope.lifetime} row={row} />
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
    </Card>
  )
}
