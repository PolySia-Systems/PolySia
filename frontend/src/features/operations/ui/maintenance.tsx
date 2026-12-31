import { Collapsible, CollapsibleTrigger, CollapsibleContent } from "@/components/ui/collapsible"
import { download } from "@/platform/format/download"
import { utc } from "@/platform/format/time"
import { useState } from "react"
import { Button } from "@/components/ui/button"
import { Alert } from "@/components/ui/alert"
import type { OperationsState } from "../state/use-operations"

export function Maintenance({ state: s }: { state: OperationsState }) {
  const [review, setReview] = useState("")
  const [offered, setOffered] = useState(false)
  const status = s.notice.data
  const change = status && status.phase !== "unconfigured" ? status : null
  const channel = status?.channel
  const copy = s.moved ? undefined : s.copy
  const allowed =
    change?.phase === "staged" &&
    (!change.version || channel?.status === "available") &&
    !s.notice.error &&
    !s.moved &&
    s.ready &&
    !change.holds.length
  const terms = change ? change.id + change.target + (change.version ?? "") : ""
  if (review && (!allowed || review !== terms)) setReview("")
  return (
    <section className="grid gap-3 border-t pt-4">
      <h2 className="text-base">Updates and maintenance</h2>
      {channel && !s.moved && !s.notice.error && (
        <p>
          Stable releases · {channel.status.replaceAll("_", " ")}
          {channel.checked && <> · Last check {utc(channel.checked * 1000)}</>}
          {channel.status === "unavailable" || channel.status === "stale"
            ? " · Host will retry. An earlier offer may have changed."
            : null}
        </p>
      )}
      <div className="flex items-center justify-between flex-wrap gap-2">
        <strong>
          Release ·{" "}
          {s.notice.error || s.moved
            ? "Unknown"
            : (status?.phase.replaceAll("_", " ") ?? "Checking")}
        </strong>
        <Button variant="outline" onClick={() => s.notice.refetch()} disabled={s.notice.isFetching}>
          Check release
        </Button>
      </div>
      {channel && !s.moved && !s.notice.error && (
        <div className="grid gap-1">
          <Button
            variant="outline"
            disabled={
              s.checkStable.isPending ||
              s.notice.isFetching ||
              !!(
                change &&
                !(
                  ["verified", "rolled_back", "withdrawn"].includes(change.phase) ||
                  (change.phase === "staged" && change.version)
                )
              )
            }
            onClick={() => void s.checkStable.run(undefined)}
          >
            Check stable releases now
          </Button>
          <p role="status">{s.discovery}</p>
        </div>
      )}
      {change && !s.moved && (
        <>
          <p>
            {s.notice.error ? "Last known target" : "Proposed revision"} ·{" "}
            <bdi>{change.target}</bdi>
            {change.version && <> · v{change.version}</>}
          </p>
          <p>{change.detail}</p>
          {change.phase === "staged" && !s.notice.error && (
            <div className="grid gap-2">
              {change.holds.includes("shadow") && (
                <Alert>
                  Maintenance held. Pause supervision and resolve unfinished Shadow work.
                </Alert>
              )}
              {change.holds.includes("execution") && (
                <Alert>
                  Maintenance held. Check orders, settlements, remaining shares and reserves in Accounts.
                  Keep supervision running until settlement is verified. Once flat, stop the
                  mandate and disconnect read access. Keep the receipts.
                </Alert>
              )}
              {allowed && (
                <p>No pending work reported. The host checks again before and after shutdown.</p>
              )}
            </div>
          )}
          {allowed &&
            (review === terms ? (
              <div className="border-s-2 ps-4 grid gap-2">
                <strong>
                  Request {change.target} on {s.health.data?.environment}?
                </strong>
                <p>
                  Maintenance can interrupt readers and access. Inspect active work, finish edits
                  and have the operator confirm recovery and compatibility first. A request does not
                  verify installation.
                </p>
                <div className="flex gap-2 flex-wrap">
                  <Button
                    disabled={s.submit.isPending || s.notice.isFetching}
                    onClick={() => {
                      setReview("")
                      void s.submit.run(change)
                    }}
                  >
                    {change.version ? "Update to v" + change.version : "Request staged release"}
                  </Button>
                  <Button variant="ghost" onClick={() => setReview("")}>
                    Cancel
                  </Button>
                </div>
              </div>
            ) : (
              <Button
                variant="outline"
                disabled={s.submit.isPending || s.notice.isFetching}
                onClick={() => setReview(terms)}
              >
                Review staged release
              </Button>
            ))}
        </>
      )}
      {s.submit.error && <Alert>{s.submit.error.message}</Alert>}
      {s.result && <p role="status">{s.result}</p>}
      <Collapsible className="border-t pt-3">
        <CollapsibleTrigger>Private backup</CollapsibleTrigger>
        <CollapsibleContent>
          <div className="grid gap-3">
            <p>
              Unencrypted SQL contains private notes, settings, wallets, drafts, simulation records
              and evidence. It excludes host accounts, roles, credentials and Docker configuration.
              Choose encrypted owner storage before starting.
            </p>
            <p>
              Browser downloads must be under 256 MiB. For larger archives under 320 MiB, open the
              trusted release over the private connection. Run{" "}
              <code className="wrap-anywhere">python3 tools/maintenance.py backup --help</code> to
              choose a new private file and the source project. Verify an independent copy and test
              recovery separately.
            </p>
            {s.archive.isPending ? (
              <Button onClick={s.cancel} variant="outline">
                Cancel transfer
              </Button>
            ) : (
              !copy && (
                <Button
                  variant="outline"
                  disabled={!s.ready}
                  onClick={() => {
                    setOffered(false)
                    void s.archive.run(undefined)
                  }}
                >
                  Receive and verify backup
                </Button>
              )
            )}
            {s.archive.error && <Alert>{s.archive.error.message}</Alert>}
            {s.message && <p role="status">{s.message}</p>}
            {copy && (
              <>
                <p>
                  Verified transfer · {copy.workspace} · {copy.revision} · {utc(copy.received)} ·{" "}
                  {copy.size} bytes
                </p>
                <p>SHA-256 · {copy.sha}</p>
                <p>Reference · {copy.reference}</p>
                {copy.warning && (
                  <Alert>Near the archive limit. Review storage growth before adding runs.</Alert>
                )}
                <div className="flex gap-2 flex-wrap">
                  <Button
                    onClick={() => {
                      download(copy.file, copy.name)
                      setOffered(true)
                    }}
                  >
                    Download verified file
                  </Button>
                  <Button variant="outline" onClick={s.discard}>
                    Discard local copy
                  </Button>
                </div>
                {offered && (
                  <p role="status">
                    Download requested. The browser cannot confirm the file was saved. Check the
                    destination and digest.
                  </p>
                )}
              </>
            )}
          </div>
        </CollapsibleContent>
      </Collapsible>
    </section>
  )
}
