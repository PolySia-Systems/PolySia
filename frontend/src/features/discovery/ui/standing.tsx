import { useState, useRef, useLayoutEffect } from "react"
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
  returnAnchor = false,
  reviewTarget = false,
}: {
  compact?: boolean
  inspector?: boolean
  returnAnchor?: boolean
  reviewTarget?: boolean
  research: Standing
  address: string
  zone: string
}) {
  const selected = research.current(address)
  const data = selected ? research.standing : undefined
  const row = data?.rows[0]
  const record = research.existing(address)
  const pending = research.unresolved(address)
  const [open, setOpen] = useState(reviewTarget)
  const reviewButton = useRef<HTMLButtonElement>(null)
  const bookmark = useRef<HTMLButtonElement>(null)
  const check = useRef<HTMLButtonElement>(null)
  const outcome = useRef<HTMLParagraphElement>(null)
  const saving = useRef(false)
  useLayoutEffect(() => {
    if (!saving.current || research.busy) return
    saving.current = false
    const target = check.current ?? outcome.current ?? bookmark.current
    const active = document.activeElement
    if (
      target &&
      (active === document.body ||
        active === target.closest('[role="dialog"]') ||
        active === bookmark.current ||
        active === check.current)
    ) {
      target.focus({ preventScroll: true })
      target.scrollIntoView({ block: "center" })
    }
  }, [research.busy, pending, research.status])
  const requested = useRef(false)
  useLayoutEffect(() => {
    if (!requested.current || research.busy) return
    requested.current = false
    if (document.activeElement === reviewButton.current && !research.error && data) {
      const target = bookmark.current
      target?.focus({ preventScroll: true })
      target?.scrollIntoView({ block: "nearest" })
    }
  }, [research.busy, research.error, data])

  const review = (
    <Button
      className="w-full px-1 py-1.5 text-caption scroll-mb-6"
      variant="outline"
      disabled={research.busy}
      ref={reviewButton}
      id={
        compact
          ? "comparison-standing-" + address
          : returnAnchor
            ? "standing-" + address
            : undefined
      }
      focusableWhenDisabled
      onClick={() => {
        requested.current = true
        void research.review(address)
      }}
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
          {pending ? (
            <Alert>
              Save unconfirmed · {periods[pending.data.period]} ·{" "}
              {observationTime(pending.data.observed_at, zone, true)}.
              {record
                ? " A different standing is on file. This request is still unresolved."
                : " Check the workspace before trying again."}
            </Alert>
          ) : record ? (
            <p>
              Saved{!record.visible ? " · hidden" : ""} · revision {record.revision}. First evidence
              from {observationTime(record.evidence.observed_at, zone, true)} retained.
            </p>
          ) : data.observation_id && !data.stale && !research.error ? (
            <>
              <Button
                disabled={research.busy}
                className="scroll-mb-6"
                ref={bookmark}
                focusableWhenDisabled
                onClick={() => {
                  saving.current = true
                  void research.save()
                }}
              >
                <Bookmark data-icon="inline-start" /> Save research
              </Button>
              <p className="text-muted-foreground">
                {data.projection?.discovery
                  ? "Saves this standing with the original event and sampled lists."
                  : "Bookmarks this standing only."}{" "}
                A newer observation or expiry may require another review.
              </p>
            </>
          ) : (
            <p>Refresh for a current recorded standing before saving.</p>
          )}
          {research.saveError && <Alert>{research.saveError.message}</Alert>}
          {research.status && (
            <p ref={outcome} tabIndex={-1} role="status">
              {research.status}
            </p>
          )}
          {research.assess && (
            <Button variant="outline" disabled={research.busy} onClick={research.assess}>
              Assess this wallet
            </Button>
          )}
          {pending?.retry && !record && (
            <Button
              disabled={research.busy}
              onClick={() => {
                saving.current = true
                void research.retry(pending)
              }}
            >
              Retry identical bookmark
            </Button>
          )}
          {pending && (
            <Button
              ref={check}
              focusableWhenDisabled
              disabled={research.busy}
              onClick={() => {
                saving.current = true
                void research.check(pending)
              }}
            >
              Check saved research
            </Button>
          )}
        </div>
      )}
    </div>
  )
}
