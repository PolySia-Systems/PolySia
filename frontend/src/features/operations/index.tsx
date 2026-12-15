import { CircleHelp, CircleCheck, ShieldAlert, RefreshCw } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Alert } from "@/components/ui/alert"
import { nextAction } from "@/domain/signals"
import { useOperations } from "./state/use-operations"
import { Maintenance, download } from "./ui/maintenance"

export default function Operations({
  openRun,
  openShared,
}: {
  openRun: (id: string) => void
  openShared: (id: string) => void
}) {
  const s = useOperations()
  const health = s.health.data
  const geo = s.geo.data
  const slots = s.slots.data
  const verified = !!slots && s.holderList === slots
  const checkProgress = !!s.unconfirmed?.length
  const release = s.notice.data?.phase
  const incident =
    release === "failed" || release === "rollback_failed" || release === "rolling_back"
  const Icon = !s.fresh ? CircleHelp : geo?.blocked ? ShieldAlert : CircleCheck
  const issue = s.moved
    ? "Installation changed"
    : s.health.error
      ? "Readiness unknown"
      : !health
        ? "Checking readiness"
        : !health.ready
          ? "Workspace unavailable"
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
    <div className="grid gap-6 max-w-6xl mx-auto wrap-anywhere">
      <div className="flex items-center justify-between flex-wrap gap-3">
        <div>
          <p className="text-sm text-muted-foreground mb-1">
            Operations · {health?.environment ?? "Workspace unknown"}
          </p>
          <h1>{issue}</h1>
          <p className="text-sm text-muted-foreground mt-1">
            Worker progress unknown here. Check scans separately.
          </p>
        </div>
        <Button
          variant="outline"
          disabled={s.health.isFetching}
          onClick={() => {
            void s.health.refetch()
            void s.slots.refetch()
            void s.notice.refetch()
          }}
        >
          <RefreshCw aria-hidden />
          Refresh status
        </Button>
      </div>
      {s.degraded && (
        <Alert>
          Some application diagnostics may be missing. Check collection and the worker separately.
          Use the run journal to verify effects.
        </Alert>
      )}
      {checkProgress && (
        <Alert>
          {s.unconfirmed?.length} supervised{" "}
          {s.unconfirmed?.length === 1 ? "account has" : "accounts have"} no recent poll on record.
          New activity may be missing. Inspect the affected journal and check the worker privately.
          A pause can leave reading enabled.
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
          {s.health.error.message} Treat previous status as historical. Check the private connection
          and operator status.
        </Alert>
      )}
      {health && !health.ready && (
        <Alert>
          {health.error.replaceAll("_", " ")} · {nextAction(health.diagnostic)} Inspect the service
          before making changes.
        </Alert>
      )}
      <div className="grid grid-cols-[1.4fr_1fr] @max-[48rem]:grid-cols-1 gap-5">
        <div className="grid gap-5 text-sm min-w-0 content-start">
          <section className="grid gap-2 rounded-panel border bg-surface p-5">
            <h2>{health ? "Shadow · Live disabled" : "Mode unverified"}</h2>
            <p>
              {s.health.error ? "Last known revision" : "Running revision"} ·{" "}
              <bdi>{health?.release.source_revision?.slice(0, 12) ?? "Unknown"}</bdi>
            </p>
            {health && (
              <>
                <p>Observed {health.diagnostic.observed_at}</p>
                <details>
                  <summary className="cursor-pointer py-3 min-h-target">Service details</summary>
                  <p>Revision · {health.release.source_revision ?? "Unknown"}</p>
                  <p>
                    Database {health.database ?? "unknown"} · Schema {health.schema ?? "unknown"}
                  </p>
                  <p>
                    Python {health.python} · NautilusTrader{" "}
                    {health.release.packages["nautilus-trader"] ?? "unknown"} · Polymarket SDK{" "}
                    {health.release.packages["polymarket-client"] ?? "unknown"}
                  </p>
                  <p>Installed versions do not confirm execution.</p>
                </details>
              </>
            )}
          </section>
          <section className="grid gap-3">
            <h2>Supervised reading</h2>
            {verified ? (
              <>
                <p className="font-medium">
                  {slots.occupied} of {slots.limit} reader slots in use
                </p>
                <p className="text-muted-foreground">
                  {new Date(slots.observed_ms).toISOString()} · Pausing entries can leave a reader
                  in use.
                </p>
                {slots.holders.map((h) => (
                  <button
                    key={h.target}
                    id={"row-" + h.target}
                    className="text-start grid gap-1 p-4 bg-surface border rounded-panel hover:border-primary"
                    onClick={() =>
                      h.mode === "independent" ? openRun(h.target) : openShared(h.target)
                    }
                  >
                    <strong>
                      {h.mode === "independent" ? "Independent Shadow" : "Shared Forward"} ·{" "}
                      {h.slots} {h.slots === 1 ? "reader" : "readers"}
                    </strong>
                    <span>{h.target}</span>
                    {s.unconfirmed?.includes(h) && (
                      <strong>
                        {h.last_poll_ms === null
                          ? "No recorded poll"
                          : "Check the gap since this poll"}
                      </strong>
                    )}
                    <span>
                      Last poll ·{" "}
                      {h.last_poll_ms ? new Date(h.last_poll_ms).toISOString() : "Unknown"}
                    </span>
                  </button>
                ))}
              </>
            ) : (
              <p>
                {s.slots.isPending
                  ? "Checking readers…"
                  : "Reader occupancy unknown. Refresh status or check the operator console."}
              </p>
            )}
            <p>Monitoring is a saved instruction. A poll cannot prove current coverage.</p>
            <details>
              <summary className="cursor-pointer min-h-target py-3">
                Check worker progress privately
              </summary>
              <p>
                In Grafana Viewer, open Inspect worker subscription scans for this workspace and
                revision. A scan is normally due every {s.scanSeconds} seconds. The reminder appears
                after three intervals without a recorded poll, or when none is known. Allow for
                collection delay and an in-flight read before judging progress.
              </p>
              <p>
                Idle means no eligible subscription at that scan. Deferred work waits for
                maintenance. Neither is a poll or match.
              </p>
              <p>
                If scans stop advancing, check Recent instrument collection for both services and
                review the last operation time. Missing telemetry leaves progress unknown. With the
                installation’s project selected, run{" "}
                <code>docker compose ps --all shadow-worker</code> from its release directory on the
                host. An exited worker cannot schedule polls. Check the operator’s recovery
                instructions and verify new scans and existing pauses after restart.{" "}
                <code>python3 tools/ops.py status --json</code> checks application readiness only.
              </p>
            </details>
          </section>
          <details className="border-t py-2">
            <summary className="cursor-pointer py-3 min-h-target font-semibold">
              Investigate & export diagnostics
            </summary>
            <p>
              Use the installation’s reported Grafana loopback port through the private SSH tunnel.
              In Viewer, select this workspace, revision and the ten minutes around the observation.
              Check PolySia health, worker scans, collection lag and the operation reference. An
              idle scan alone proves no market read.
            </p>
            <pre className="my-4 whitespace-pre-wrap text-caption">{s.summary}</pre>
            <Button
              variant="outline"
              onClick={() =>
                download(
                  new Blob([s.summary], { type: "application/json" }),
                  "polysia-diagnostics.json"
                )
              }
            >
              Download this diagnostic
            </Button>
          </details>
        </div>
        <div className="grid gap-5 text-sm content-start min-w-0">
          <section className="bg-surface rounded-panel border p-5 grid gap-3">
            <h2>Server connection</h2>
            <p className="flex items-center gap-2 font-semibold">
              <Icon aria-hidden className="size-5 text-primary" />
              {s.fresh
                ? geo?.blocked
                  ? "Restricted"
                  : "Not blocked"
                : s.geo.isFetching
                  ? "Checking…"
                  : "Unknown"}
            </p>
            <p>
              Polymarket checks the server’s outgoing connection. This grants no authority to open
              or close positions.
            </p>
            {geo && !s.moved && geo.workspace === health?.environment && (
              <p>
                {!s.fresh && "Historical · "}
                {geo.country}
                {geo.region && " · " + geo.region} · {Math.floor(s.age / 1000)} seconds ago
              </p>
            )}
            <details>
              <summary className="cursor-pointer py-3 min-h-target">Restriction check</summary>
              <p>
                Polymarket geoblock ·{" "}
                {geo && !s.moved && geo.workspace === health?.environment
                  ? geo.checked_at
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
            </details>
          </section>
          <Maintenance state={s} />
        </div>
      </div>
    </div>
  )
}
