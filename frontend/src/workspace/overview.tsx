import { Alert } from "@/components/ui/alert"
import { useOrderAttention, useOverview } from "@/platform/preferences/attention"
import { Button } from "@/components/ui/button"
import type { VisitLink } from "./navigation"
import { utc } from "@/platform/format/time"

export function Overview({ accounts, operations }: { accounts: VisitLink; operations: VisitLink }) {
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
            {summary?.connections
              ? "Select an account to verify cash, commitments and available funds."
              : "Explore traders or open account access."}{" "}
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
