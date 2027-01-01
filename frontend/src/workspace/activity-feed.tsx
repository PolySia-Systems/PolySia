import { useState } from "react"
import { AlertCircle, CheckCircle2 } from "lucide-react"
import { useAlertHistory } from "@/platform/preferences/attention"
import { utc } from "@/platform/format/time"
import { Segments } from "@/components/controls"
import { Button } from "@/components/ui/button"

export function ActivityFeed() {
  const { alerts, status } = useAlertHistory()
  const [view, change] = useState<"attention" | "recent">("attention")
  const events = alerts?.events
    .filter((event) => view === "recent" || event.active)
    .sort((a, b) => b.since - a.since)
  return (
    <section aria-label="Service events" className="grid gap-3">
      <div className="flex items-center justify-between flex-wrap gap-2">
        <Segments
          label="Service events"
          options={{ attention: "Attention", recent: "Recent" }}
          value={view}
          onChange={change}
        />
        <Button variant="ghost" disabled={status.isFetching} onClick={() => void status.refetch()}>
          {status.isFetching ? "Checking…" : "Refresh alerts"}
        </Button>
      </div>
      {!alerts || alerts.mode === "unverified" ? (
        <p role="status" className="text-warning">
          Alert history unverified. Check service status.
        </p>
      ) : (
        <p className="text-caption text-muted-foreground">
          Alert delivery {alerts.mode}
          {alerts.observed ? " · " + utc(alerts.observed * 1000) : ""}
        </p>
      )}
      {events?.length ? (
        <ul className="divide-y border-y">
          {events.map((event) => {
            const Icon = event.active ? AlertCircle : CheckCircle2
            return (
              <li key={event.reference} className="grid grid-cols-[auto_1fr] gap-x-3 py-3">
                <Icon
                  aria-hidden
                  className={event.active ? "size-4 text-warning" : "size-4 text-muted-foreground"}
                />
                <strong className="text-sm">
                  {event.category} · {event.active ? "Needs attention" : "Recovered"}
                </strong>
                <p className="col-start-2 text-caption text-muted-foreground">
                  {utc(event.since * 1000)} · {event.result}
                  {event.acknowledged && " · Acknowledged"}
                </p>
              </li>
            )
          })}
        </ul>
      ) : (
        alerts &&
        alerts.mode !== "unverified" && (
          <p className="text-sm">
            {view === "recent" ? "No recent service alerts." : "No active service alerts."}
          </p>
        )
      )}
    </section>
  )
}
