import { Alert } from "@/components/ui/alert"
import { useOrderAttention } from "@/platform/preferences/attention"
import { Button } from "@/components/ui/button"
import type { VisitLink } from "./navigation"
import { utc } from "@/platform/format/time"

export function Overview({ accounts, operations }: { accounts: VisitLink; operations: VisitLink }) {
  const attention = useOrderAttention()
  const record =
    attention.isError || attention.isPaused || attention.isFetching ? undefined : attention.data
  const summary = record?.snapshot
  const item = summary?.priority
  return (
    <section aria-label="Owner overview" className="grid gap-2 border-b pb-3 text-sm wrap-anywhere">
      <div className="flex flex-wrap gap-x-4 gap-y-1 items-baseline">
        <h2>
          {summary
            ? summary.restriction === "halted"
              ? "Live halted"
              : summary.restriction === "entries_paused"
                ? "Entries paused"
                : "No installation hold"
            : attention.isFetching
              ? "Checking restrictionsâ€¦"
              : "Restrictions unverified"}
        </h2>
        {summary && (
          <span>As of {utc(summary.observed)} Â· Separate trading permission required</span>
        )}
      </div>
      {record?.pending && (
        <p role="alert" className="font-medium">
          Unresolved order Â· Check before acting again.{" "}
          {item && (
            <>
              {item.status} Â· {item.reserve} pUSD reserved for this instruction Â· Wallet{" "}
              <bdi>{item.wallet}</bdi> Â· Intent <bdi>{item.intent}</bdi>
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
                  " connections Â· " +
                  summary.blocked +
                  " paused or unavailable"
                : "No connected account"}{" "}
              Â· {summary.supervised} Shadow subscriptions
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
          <Button
            variant="ghost"
            disabled={attention.isFetching}
            onClick={() => void attention.refetch()}
          >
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
