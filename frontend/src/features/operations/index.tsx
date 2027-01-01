import { useState } from "react"
import { PageHeading } from "@/workspace/page-tools"
import { SectionTabs } from "@/workspace/section-tabs"
import { LayoutGrid, Timer, SlidersHorizontal } from "lucide-react"
import { PrivateDetails } from "@/components/private"
import type { VisitLink } from "@/workspace/navigation"
import { Collapsible, CollapsibleTrigger, CollapsibleContent } from "@/components/ui/collapsible"
import { ExactEvidence } from "@/financial/report"
import { utc } from "@/platform/format/time"
import {
  CircleHelp,
  CircleCheck,
  ShieldAlert,
  RefreshCw,
  Radio,
  Server,
  Globe,
  TriangleAlert,
} from "lucide-react"
import { Button } from "@/components/ui/button"
import { Alert } from "@/components/ui/alert"
import { nextAction } from "@/domain/signals"
import { useOperations } from "./state/use-operations"
import { Limits } from "./ui/limits"
import { Protection, PrivateEvidence } from "./ui/protection"
import { CopyBreakdown } from "@/workspace/copy-progress"
import { Maintenance } from "./ui/maintenance"

const sections = [
  ["Overview", LayoutGrid],
  ["Timings", Timer],
  ["Controls", SlidersHorizontal],
  ["Maintenance", Server],
] as const
type Section = (typeof sections)[number][0]

export default function Operations({
  controlsVisit,
  active,
  reduced = false,
  installed = false,
  openRun,
  openShared,
  wallets,
}: {
  controlsVisit?: string
  wallets: VisitLink
  active: boolean
  reduced?: boolean
  installed?: boolean
  openRun: (id: string) => void
  openShared: (id: string) => void
}) {
  const [section, select] = useState<Section>("Overview")
  const [lastRequest, remember] = useState<string>()
  if (controlsVisit !== lastRequest) {
    remember(controlsVisit)
    if (controlsVisit) select("Controls")
  }
  function reveal(name: Section, id: string) {
    select(name)
    requestAnimationFrame(() => document.getElementById(id)?.focus())
  }
  const s = useOperations(active, reduced, installed)
  const health = s.health.data
  const geo = s.geo.data
  const slots = s.slots.data
  const verified = !!slots && s.holderList === slots
  const checkProgress = !!s.unconfirmed?.length
  const inspect = (h: NonNullable<typeof slots>["holders"][number]) =>
    h.mode === "independent" ? openRun(h.target) : openShared(h.target)
  const release = s.notice.data?.phase
  const incident =
    release === "failed" || release === "rollback_failed" || release === "rolling_back"
  const Icon = !s.fresh ? CircleHelp : geo?.blocked ? ShieldAlert : CircleCheck
  const capacityWarning = s.limits.status.error
    ? "Public capacity unknown"
    : s.limits.state?.held
      ? "Public reads on hold"
      : undefined
  const readerStatus = !verified
    ? s.slots.isPending
      ? "Checking reader activity"
      : "Reader activity unverified"
    : checkProgress
      ? "Recent polls missing"
      : !slots.occupied
        ? "No readers assigned"
        : "Recent polls recorded"
  const issue = s.moved
    ? "Installation changed"
    : s.health.error
      ? "Readiness unknown"
      : !health
        ? "Checking readiness"
        : !health.ready
          ? health.core_ready
            ? "Matching unavailable"
            : "Workspace unavailable"
          : s.notice.error
            ? "Release status unknown"
            : incident
              ? "Check release recovery"
              : s.slots.error || (slots && !verified)
                ? "Monitoring status unknown"
                : s.degraded
                  ? "Diagnostic collection degraded"
                  : checkProgress
                    ? "Check worker progress"
                    : "Application ready"
  return (
    <div className="wrap-anywhere">
      <div className="wtop">
        <PageHeading title="Command Center" />
        <Button
          variant="outline"
          disabled={s.health.isFetching}
          focusableWhenDisabled
          onClick={() => {
            void s.health.refetch({ cancelRefetch: false })
            void s.slots.refetch({ cancelRefetch: false })
            void s.notice.refetch({ cancelRefetch: false })
            if (!s.moved) void s.limits.status.refetch({ cancelRefetch: false })
          }}
        >
          <RefreshCw aria-hidden />
          Refresh status
        </Button>
      </div>
      <SectionTabs
        label="Command Center sections"
        items={sections}
        selected={section}
        choose={select}
      />
      <div className="grid min-w-0 gap-4 text-sm">
        <div className="flex items-center justify-between flex-wrap gap-3 border-b pb-3">
          <div>
            <p className="text-caption text-muted-foreground mb-1">
              Operations · {health?.environment ?? "Workspace unknown"}
            </p>
            <div className="flex flex-wrap gap-x-4 gap-y-1 items-center">
              <h2 className="text-base font-semibold" aria-live="polite">
                {issue}
              </h2>
              {!s.moved && capacityWarning && (
                <Button
                  variant="ghost"
                  className="text-warning px-2"
                  onClick={() => reveal("Controls", "public-capacity")}
                >
                  <TriangleAlert className="size-4 shrink-0" aria-hidden />
                  <span role="status" className="underline underline-offset-4">
                    {capacityWarning}
                  </span>
                </Button>
              )}
            </div>
            {!s.moved && (
              <div className="flex items-center flex-wrap gap-x-3 text-caption text-muted-foreground">
                <Button
                  variant="plain"
                  size="plain"
                  className="min-h-target gap-2 text-primary underline underline-offset-4"
                  onClick={() => reveal("Overview", "reader-status")}
                >
                  <Radio aria-hidden className="size-4" />
                  {readerStatus}
                </Button>
                <span>Service readiness does not grant trading access.</span>
                <a {...wallets}>Review controls in Accounts</a>
              </div>
            )}
          </div>
        </div>
        {installed && !s.moved && <Protection state={s} />}
        {s.degraded && (
          <Alert>
            Some application diagnostics may be missing. Check collection and the worker separately.
            Use the run journal to verify effects.
          </Alert>
        )}
        {checkProgress && (
          <Alert>
            <div className="grid gap-1">
              <strong>No recent poll confirmed. New activity may be missing.</strong>
              <p>Inspect the last recorded activity before changing monitoring.</p>
            </div>
            {s.unconfirmed?.map((h) => (
              <Button
                variant="outline"
                key={h.target}
                id={active ? "row-" + h.target : undefined}
                onClick={() => inspect(h)}
              >
                Inspect {h.mode === "independent" ? "Independent" : "Shared"} activity
                {s.unconfirmed!.length > 1 ? " · " + h.target : ""}
              </Button>
            ))}
          </Alert>
        )}
        {s.moved && (
          <Alert>
            Return to the intended private connection. Verify the workspace before making changes.
          </Alert>
        )}
        {incident && !s.moved && (
          <Alert>
            Do not assume the staged release is running. Check the operator’s last verified phase
            before requesting further maintenance.
          </Alert>
        )}
        {s.health.error && (
          <Alert>
            {s.health.error.message} Treat previous status as historical. Check the private
            connection and operator status.
          </Alert>
        )}
        {health && !health.ready && (
          <Alert>
            {health.core_ready && "Public research remains available. "}
            {health.error.replaceAll("_", " ")} · {nextAction(health.diagnostic)} Inspect the
            service before making changes.
          </Alert>
        )}
        <div hidden={section !== "Overview"}>
          <div className="ccCols">
            <div className="wpanel grid gap-4">
              {" "}
              <section className="grid gap-2">
                <h2 className="flex gap-2 items-center text-base">
                  <Server aria-hidden className="size-4 shrink-0 text-primary" />
                  {health && !s.health.error && !s.moved
                    ? health.live_enabled
                      ? "Live available · Check account permissions"
                      : health.mode === "live"
                        ? "Live held · Verify the host and release"
                        : "Shadow · Live disabled"
                    : "Mode unverified"}
                </h2>
                <div className="flex flex-wrap gap-x-4 gap-y-1 items-baseline justify-between tabular-nums">
                  <p>
                    {s.health.error ? "Last known revision" : "Running revision"} ·{" "}
                    <bdi className="font-mono font-medium text-caption">
                      {health?.release.source_revision?.slice(0, 12) ?? "Unknown"}
                    </bdi>
                    {health?.release.version && <> · v{health.release.version}</>}
                  </p>
                  {health && (
                    <p className="text-caption text-muted-foreground">
                      Observed {utc(health.diagnostic.observed_at)}
                    </p>
                  )}
                </div>
                {health && (
                  <Collapsible>
                    <CollapsibleTrigger>Service details</CollapsibleTrigger>
                    <CollapsibleContent>
                      <p>Revision · {health.release.source_revision ?? "Unknown"}</p>
                      <p>
                        Database {health.database ?? "unknown"} · Schema{" "}
                        {health.schema ?? "unknown"}
                      </p>
                      <p>
                        Python {health.python} · NautilusTrader{" "}
                        {health.release.packages["nautilus-trader"] ?? "unknown"} · Polymarket SDK{" "}
                        {health.release.packages["polymarket-client"] ?? "unknown"}
                      </p>
                      <p>Native matching · {health.matching ?? "unverified"}</p>
                      <p>Provider freshness depends on the last successful read.</p>
                      <p>Installed versions do not confirm execution.</p>
                    </CollapsibleContent>
                  </Collapsible>
                )}
                <div className="flex flex-wrap items-center justify-between gap-2 text-caption text-muted-foreground bg-surface px-3 py-2 border-s-2 border-primary">
                  <div className="flex-1 min-w-[min(100%,16rem)]">
                    <p>
                      Account controls require separate access. Check open commitments before
                      stopping a service.
                    </p>
                  </div>
                </div>
              </section>
              <section className="grid gap-2 border-t pt-4">
                <div className="flex flex-wrap justify-between items-center gap-2">
                  <h2 className="flex items-center gap-2 text-base">
                    <Radio aria-hidden className="size-4 text-primary" />
                    <span id="reader-status" tabIndex={-1}>
                      Supervised reading
                    </span>
                  </h2>
                  {verified && (
                    <p className="text-caption text-muted-foreground tabular-nums">
                      <strong className="text-lg tracking-tight font-semibold text-foreground">
                        {slots.occupied} of {slots.limit}
                      </strong>{" "}
                      reader slots in use
                    </p>
                  )}
                </div>
                {verified ? (
                  <>
                    <p className="text-caption text-muted-foreground tabular-nums">
                      {utc(slots.observed_ms)} · Checked {Math.floor((s.readerAge ?? 0) / 1000)} s
                      ago
                      {s.slots.isFetching && " · Refreshing"} · Pausing entries can leave a reader
                      in use.
                    </p>
                    {slots.holders.map((h) => (
                      <Button
                        variant="record"
                        className="rounded-none border-x-0 bg-transparent hover:bg-surface py-3 px-2"
                        key={h.target}
                        id={!active || s.unconfirmed?.includes(h) ? undefined : "row-" + h.target}
                        onClick={() => inspect(h)}
                      >
                        <strong>
                          {h.mode === "independent" ? "Independent Shadow" : "Shared Forward"} ·{" "}
                          {h.slots}&nbsp;{h.slots === 1 ? "reader" : "readers"}
                        </strong>
                        <span className="text-caption text-muted-foreground">{h.target}</span>
                        {h.last_poll_ms === null ? (
                          <strong>Awaiting first recorded poll</strong>
                        ) : (
                          <span>
                            {s.unconfirmed?.includes(h) ? "Check the gap since" : "Last poll ·"}{" "}
                            {utc(h.last_poll_ms)}
                          </span>
                        )}
                      </Button>
                    ))}
                  </>
                ) : (
                  <p>
                    {s.slots.isPending
                      ? "Checking readers…"
                      : "Reader occupancy unknown. Refresh status or check the operator console."}
                  </p>
                )}
                <p>A monitoring request does not confirm current coverage.</p>
                <Collapsible>
                  <CollapsibleTrigger className={checkProgress ? "text-primary" : ""}>
                    Check worker progress privately
                  </CollapsibleTrigger>
                  <CollapsibleContent>
                    <p>
                      In Grafana Viewer, open Inspect worker subscription scans for this workspace
                      and revision. A scan is normally due every {s.scanSeconds} seconds. The
                      reminder appears after three intervals without a recorded poll, or when none
                      is known. Allow for collection delay and an in-flight read before judging
                      progress.
                    </p>
                    <p>
                      Idle means no eligible subscription at that scan. Deferred work waits for
                      maintenance. Neither is a poll or match.
                    </p>
                    <p>
                      If scans stop advancing, check Recent instrument collection for both services
                      and review the last operation time. Missing telemetry leaves progress unknown.
                      With the installation’s project selected, run{" "}
                      <code>docker compose ps --all shadow-worker</code> from its release directory
                      on the host. An exited worker cannot schedule polls. Check the operator’s
                      recovery instructions and verify new scans and existing pauses after restart.{" "}
                      <code>python3 tools/ops.py status --json</code> checks application readiness
                      only.
                    </p>
                  </CollapsibleContent>
                </Collapsible>
              </section>
            </div>
            <div className="grid gap-4 min-w-0">
              <div className="wpanel">
                {" "}
                <section className="grid gap-2">
                  <h2 className="flex items-center gap-2 text-base">
                    <Globe aria-hidden className="size-4 text-primary" />
                    Server connection
                  </h2>
                  <p className="flex items-center gap-2 font-semibold text-lg tracking-tight">
                    <Icon
                      aria-hidden
                      className={
                        s.fresh && geo?.blocked ? "size-5 text-warning" : "size-5 text-primary"
                      }
                    />
                    {s.fresh
                      ? geo?.blocked
                        ? "Restricted"
                        : "Not blocked"
                      : s.geo.isFetching
                        ? "Checking…"
                        : "Unknown"}
                  </p>
                  <p className="text-muted-foreground text-caption">
                    Polymarket checks the server’s outgoing connection. This grants no authority to
                    open or close positions.
                  </p>
                  {geo && !s.moved && geo.workspace === health?.environment && (
                    <p>
                      {!s.fresh && "Historical · "}
                      {geo.country}
                      {geo.region && " · " + geo.region} · {Math.floor(s.age / 1000)} s ago
                    </p>
                  )}
                  <Collapsible>
                    <CollapsibleTrigger>Restriction check</CollapsibleTrigger>
                    <CollapsibleContent>
                      <p>
                        Polymarket geoblock ·{" "}
                        {geo && !s.moved && geo.workspace === health?.environment
                          ? utc(geo.checked_at)
                          : "No verified check"}
                      </p>
                      {s.geo.error && <p>Check unavailable. Previous readings are historical.</p>}
                      <Button
                        className="mt-2"
                        variant="outline"
                        disabled={s.geo.isFetching}
                        onClick={s.recheck}
                      >
                        {s.geo.isFetching ? "Checking…" : "Check again"}
                      </Button>
                    </CollapsibleContent>
                  </Collapsible>
                </section>
              </div>
              {installed && active && !s.moved && section === "Overview" && (
                <PrivateDetails label="Private host details and alerts">
                  <PrivateEvidence state={s} />
                </PrivateDetails>
              )}
            </div>
          </div>
        </div>
        <div hidden={section !== "Timings"}>
          <div className="wpanel grid gap-4">
            <h2 className="text-base">Copy coverage and delays</h2>
            {installed && active && !s.moved && section === "Timings" ? (
              <PrivateDetails label="Private copy diagnostics">
                <CopyBreakdown />
              </PrivateDetails>
            ) : (
              <p>
                Copy timings require a verified installation. Inspect the worker and public read
                records below.
              </p>
            )}
            <ExactEvidence
              title="Investigate & export diagnostics"
              value={s.summary}
              exportAs={{ label: "diagnostics", title: "Download this diagnostic" }}
            >
              <p>
                Use the installation’s reported Grafana loopback port through the private SSH
                tunnel. In Viewer, select this workspace, revision and the ten minutes around the
                observation. Check PolySia health, worker scans, collection lag and the operation
                reference. An idle scan alone proves no market read.
              </p>
            </ExactEvidence>
          </div>
        </div>
        <div hidden={section !== "Controls"}>
          {s.moved && <p>Read controls unavailable until the installation is verified.</p>}
          {!s.moved && (
            <div id="public-capacity" tabIndex={-1}>
              <Limits control={s.limits} />
            </div>
          )}
        </div>
        <div hidden={section !== "Maintenance"}>
          <PrivateDetails label="Private diagnostics and maintenance downloads">
            <Maintenance state={s} />
          </PrivateDetails>
        </div>
      </div>
    </div>
  )
}
