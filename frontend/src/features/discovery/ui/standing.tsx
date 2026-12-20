import { useState } from "react"
import { Collapsible, CollapsibleTrigger, CollapsibleContent } from "@/components/ui/collapsible"
import { WalletPanels } from "./profile"
import { metricOptions, metrics, presentation } from "../model/markets"
import type { Standing } from "../state/use-standing"
import { Button } from "@/components/ui/button"
import { Alert } from "@/components/ui/alert"
import { MetricValue } from "@/financial/values"
import { observationTime } from "@/platform/format/time"
import { Bookmark, ScanSearch } from "lucide-react"
import { markets, periods } from "../model/scope"

export function Profile({
  research,
  address,
  zone,
  compact = false,
  inspector = false,
}: {
  compact?: boolean
  inspector?: boolean
  research: Standing
  address: string
  zone: string
}) {
  const selected = research.current(address)
  const data = selected ? research.standing : undefined
  const row = data?.rows[0]
  const record = research.existing(address)
  const pending = research.unresolved(address)
  const [open, setOpen] = useState(false)
  const review = (
    <Button
      className="w-full px-1 py-1.5 text-caption"
      variant="outline"
      disabled={research.busy}
      onClick={() => research.review(address)}
    >
      <ScanSearch data-icon="inline-start" />
      {selected && research.busy ? (
        "Checking…"
      ) : selected && research.error ? (
        "Retry standing"
      ) : data ? (
        "Refresh standing"
      ) : compact ? (
        <>
          <span className="sr-only">Review wallet </span>Standing
        </>
      ) : (
        "Review wallet standing"
      )}
    </Button>
  )
  const actions = (
    <div className="grid grid-cols-2 gap-1 @max-[18rem]:grid-cols-1">
      {review}
      <WalletPanels
        compact={compact}
        key={research.scope.family + address}
        address={address}
        family={research.scope.family}
        zone={zone}
        attributed={
          !!row &&
          !research.error &&
          !data?.stale &&
          data?.family === "predictions" &&
          data.source_id === "data_standing" &&
          data.source_version === 2
        }
      />
    </div>
  )
  return (
    <div className={compact ? "text-caption wrap-anywhere" : "mt-2 text-caption wrap-anywhere"}>
      {inspector ? (
        <Collapsible open={open} onOpenChange={setOpen}>
          <CollapsibleTrigger>Standing &amp; public profile</CollapsibleTrigger>
          <CollapsibleContent>{actions}</CollapsibleContent>
          {!open && selected && (research.busy || research.error || data) && review}
        </Collapsible>
      ) : (
        actions
      )}
      {selected && research.error && (
        <Alert>
          {research.error.message} {data ? "Showing the last verified standing." : ""}
        </Alert>
      )}
      {data && (
        <div className="mt-3 border-s-2 border-primary ps-3 grid gap-2">
          <h3>
            {markets[data.family]} · {periods[data.period]} · PnL standing
          </h3>
          <p>
            {data.stale ? "Stale · " : ""}
            {data.coverage}
          </p>
          {row && (
            <div className="flex flex-wrap gap-3 font-medium">
              <span>Rank {row.rank ?? "unknown"}</span>
              {metricOptions(data.family).map((key) => (
                <span key={key}>
                  {metrics[key]} <MetricValue kind={presentation[key]} value={row[key]} />{" "}
                  {data.definitions[key].unit}
                </span>
              ))}
            </div>
          )}
          <p className="text-muted-foreground">
            {data.source} · {observationTime(data.observed_at, zone, true)}
          </p>
          <Collapsible>
            <CollapsibleTrigger>Scope &amp; receipt</CollapsibleTrigger>
            <CollapsibleContent>
              <p>
                {data.category ?? "All"} · {data.definitions.pnl.meaning}
              </p>
              <p>
                Provider clock{" "}
                {data.provider_at ? observationTime(data.provider_at, zone, true) : "unavailable"}
              </p>
              <code>{data.observation_id ?? "No receipt available"}</code>
            </CollapsibleContent>
          </Collapsible>
          {record ? (
            <p>
              Saved{!record.visible ? " · hidden" : ""} · revision {record.revision}. First evidence
              from {observationTime(record.evidence.observed_at, zone, true)} retained.
            </p>
          ) : data.observation_id && !data.stale ? (
            <>
              <Button
                disabled={research.busy || !!pending || !!research.error}
                onClick={research.save}
              >
                <Bookmark data-icon="inline-start" /> Save research
              </Button>
              <p className="text-muted-foreground">
                Bookmarks this standing only. A newer observation or expiry may require another
                review.
              </p>
            </>
          ) : (
            <p>Refresh for a current recorded standing before saving.</p>
          )}
          {research.saveError && <Alert>{research.saveError.message}</Alert>}
          {research.status && <p role="status">{research.status}</p>}
          {research.assess && (
            <Button variant="outline" disabled={research.busy} onClick={research.assess}>
              Assess this wallet
            </Button>
          )}
          {pending?.retry && !record && (
            <Button disabled={research.busy} onClick={() => research.retry(pending)}>
              Retry identical bookmark
            </Button>
          )}
          {pending && (
            <Button disabled={research.busy} onClick={() => research.check(pending)}>
              Check saved research
            </Button>
          )}
        </div>
      )}
    </div>
  )
}
