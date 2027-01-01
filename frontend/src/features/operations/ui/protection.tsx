import { useState } from "react"
import { InputField } from "@/components/ui/field"
import { Button } from "@/components/ui/button"
import { Card } from "@/components/ui/card"
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible"
import { utc } from "@/platform/format/time"
import { download } from "@/platform/format/download"
import type { OperationsState } from "../state/use-operations"

type Props = { state: OperationsState }

export function Protection({ state: s }: Props) {
  const [review, setReview] = useState<number>()
  const current = s.currentControl
  const pending = s.protect.isPending
  const command = (state: "open" | "halted" | "entries_paused") => {
    if (!current || pending) return
    setReview(undefined)
    void s.protect.run({ revision: current.revision, state, command: crypto.randomUUID() })
  }
  return (
    <Card
      as="section"
      className="p-4 gap-2 text-sm bg-surface shadow-none"
      aria-label="Installation controls"
    >
      <h2 className="text-base font-semibold">
        All accounts ·{" "}
        {current?.state === "halted"
          ? "Live halted"
          : current?.state === "entries_paused"
            ? "New entries paused"
            : current
              ? "No installation hold"
              : "Send status unknown"}
      </h2>
      <p>
        Halt blocks new Live orders, including exits. Earlier orders can still fill. Shadow and
        account checks continue. Before returning to Shadow, reconcile orders, verify that all
        positions are settled and disconnect in Accounts. Keep Live halted during host maintenance.
      </p>
      <div className="flex gap-2 flex-wrap">
        {current?.state !== "halted" && (
          <Button disabled={!current || pending} onClick={() => command("halted")}>
            Halt Live
          </Button>
        )}
        {current?.state === "open" && (
          <Button variant="outline" disabled={pending} onClick={() => command("entries_paused")}>
            Pause entries everywhere
          </Button>
        )}
        {current && current.state !== "open" && (
          <Button variant="outline" disabled={pending} onClick={() => setReview(current.revision)}>
            Review resume
          </Button>
        )}
        <Button
          variant="outline"
          disabled={s.control.isFetching}
          onClick={() => void s.control.refetch()}
        >
          Check restrictions
        </Button>
      </div>
      {current && current.revision === review && (
        <div className="grid gap-2">
          <p>
            Remove the installation hold at revision {review}? Existing mandates may act on new
            signals. Account stops, limits and host restrictions remain. This cannot enable Live.
          </p>
          <div className="flex flex-wrap gap-2">
            <Button disabled={!s.ready || pending} onClick={() => command("open")}>
              Confirm resume
            </Button>
            {current.state === "halted" && (
              <Button
                variant="outline"
                disabled={!s.ready || pending}
                onClick={() => command("entries_paused")}
              >
                Allow authorized reductions only
              </Button>
            )}
            <Button variant="outline" onClick={() => setReview(undefined)}>
              Keep hold
            </Button>
          </div>
        </div>
      )}
      <p role="status">
        {pending
          ? "Checking the requested change…"
          : s.attempted && current?.command === s.attempted.command
            ? "Confirmed revision " + current.revision
            : s.attempted
              ? "Change unconfirmed. Check restrictions before another action."
              : current
                ? "Revision " + current.revision
                : "Check the private connection."}
      </p>
      {s.protect.error && current?.command !== s.attempted?.command && (
        <p>{s.protect.error.message}</p>
      )}
    </Card>
  )
}

export function PrivateEvidence({ state: s }: Props) {
  const [filter, setFilter] = useState("")
  const [copied, say] = useState("")
  const history = s.history.error ? undefined : s.history.data
  const notifications = history?.notifications
  const entries = history?.entries.filter((e) =>
    [e.reference, e.reason, e.scope].some((value) => value.includes(filter.trim()))
  )
  async function copy(value: string) {
    try {
      await navigator.clipboard.writeText(value)
      say("Copied")
    } catch {
      say("Select and copy the value manually.")
    }
  }
  return (
    <Card as="section" className="p-5 gap-2 text-sm">
      <HostEvidence observation={s.host} copy={copy} />
      <Collapsible
        onOpenChange={(open) => {
          if (open) void s.history.refetch()
        }}
      >
        <CollapsibleTrigger>Recent application problems and alerts</CollapsibleTrigger>
        <CollapsibleContent className="grid gap-2">
          <h3>Private alerts</h3>
          <p>
            {notifications?.mode === "enabled"
              ? "Telegram ending " + notifications.destination + "."
              : notifications?.mode === "off"
                ? "Off · Use the private host guide to test and confirm one destination."
                : "Alert coverage unverified."}{" "}
            A host outage can stop delivery. Acceptance does not confirm that you saw the message.
          </p>
          {notifications?.events.map((event) => (
            <div className="grid gap-1 border-t pt-2" key={event.reference}>
              <strong>
                {event.category} · {event.active ? "Needs attention" : "Recovered"}
              </strong>
              <p>
                {utc(event.since * 1000)} · Notification {event.result}
                {event.acknowledged && " · Acknowledged"}
              </p>
              <code className="wrap-anywhere">{event.reference}</code>
              <Button variant="outline" onClick={() => void copy(event.reference)}>
                Copy alert reference
              </Button>
            </div>
          ))}
          <p>Last 64 local events since app startup. Worker logs are separate.</p>
          <InputField
            id="incident-filter"
            label="Filter by reference, source or reason"
            value={filter}
            onChange={(event) => setFilter(event.target.value)}
            maxLength={64}
          />
          <Button
            variant="outline"
            disabled={s.history.isFetching}
            onClick={() => void s.history.refetch()}
          >
            Refresh problems
          </Button>
          {history?.truncated && <p>Older events expired.</p>}
          {history?.degraded && <p>Some logs could not be delivered.</p>}
          {!entries ? (
            <p>{s.history.isFetching ? "Checking…" : "History unavailable."}</p>
          ) : !entries.length ? (
            <p>No matching recent problems.</p>
          ) : (
            <>
              <Button
                variant="outline"
                onClick={() =>
                  download(
                    new Blob(
                      [
                        JSON.stringify({
                          version: 1,
                          source: "app",
                          truncated: history?.truncated,
                          entries,
                        }),
                      ],
                      { type: "application/json" }
                    ),
                    "polysia-diagnostics.json"
                  )
                }
              >
                Download filtered diagnostics
              </Button>
              {entries.map((event, i) => (
                <div key={event.reference + i} className="border-t pt-2">
                  <p>
                    {utc(event.observed_at)} · {event.scope} · {event.reason.replaceAll("_", " ")}
                  </p>
                  <p>{event.next_action}</p>
                  <code>{event.reference}</code>
                  <Button variant="outline" onClick={() => void copy(event.reference)}>
                    Copy reference
                  </Button>
                </div>
              ))}
            </>
          )}
        </CollapsibleContent>
      </Collapsible>
      <p role="status">{copied}</p>
    </Card>
  )
}

function capacity(available: number | null, total?: number | null) {
  if (available == null) return "Unknown"
  const gib = (bytes: number) => (bytes / 1073741824).toFixed(2) + " GiB"
  return total == null
    ? gib(available) + " available"
    : gib(available) + " of " + gib(total) + " available"
}

export function HostEvidence({
  observation,
  copy,
}: {
  observation: Props["state"]["host"]
  copy: (value: string) => Promise<void>
}) {
  const host = observation.error || observation.isFetching ? undefined : observation.data
  return (
    <Collapsible
      onOpenChange={(open) => {
        if (open) void observation.refetch()
      }}
    >
      <CollapsibleTrigger>Private host details</CollapsibleTrigger>
      <CollapsibleContent className="grid gap-2">
        <p>
          Historical sample at private connection, valid only at the time shown. Routes may have
          changed. Reconnect with the private launcher for a new observation. Browser and execution
          egress can differ.
        </p>
        {host?.observed ? (
          <>
            <p className="text-caption text-muted-foreground">
              Observed {utc(host.observed * 1000)}
            </p>
            <dl className="grid gap-3 rounded-control border p-3 tabular-nums [&_dt]:text-caption [&_dt]:text-muted-foreground [&_dd]:font-medium">
              <div>
                <dt>CPU busy</dt>
                <dd>
                  {host.cpu
                    ? ((100 * host.cpu.busy) / host.cpu.total).toFixed(1) +
                      "% over " +
                      host.cpu.elapsed_ms +
                      " ms"
                    : "Unknown"}
                </dd>
              </div>
              <div>
                <dt>Memory</dt>
                <dd>{capacity(host.memory_available, host.memory_total)}</dd>
              </div>
              <div>
                <dt>Installation disk</dt>
                <dd>{capacity(host.disk_free, host.disk_total)}</dd>
              </div>
              <div>
                <dt>Host uptime</dt>
                <dd>
                  {host.uptime_seconds == null
                    ? "Unknown"
                    : Math.floor(host.uptime_seconds / 3600) +
                      " h " +
                      Math.floor((host.uptime_seconds % 3600) / 60) +
                      " min"}
                </dd>
              </div>
              <div>
                <dt>Worker revision</dt>
                <dd className="wrap-anywhere">{host.worker_revision ?? "Unknown"}</dd>
              </div>
            </dl>
            {[
              ["IPv4", host.ipv4],
              ["IPv6", host.ipv6],
            ].map(([label, address]) => (
              <div key={label}>
                {label} · <bdi>{address ?? "Unknown"}</bdi>{" "}
                {address && (
                  <Button variant="outline" onClick={() => void copy(address)}>
                    Copy {label}
                  </Button>
                )}
              </div>
            ))}
          </>
        ) : (
          <p>
            {observation.isFetching
              ? "Checking…"
              : observation.error
                ? "Host details unavailable. Check your private connection and retry."
                : observation.expired
                  ? "Host observation expired or clocks disagree. Reconnect for a fresh sample."
                  : "No recent host sample. IPv4, IPv6, CPU, memory and disk unknown."}
          </p>
        )}
        <Button
          variant="outline"
          disabled={observation.isFetching}
          onClick={() => void observation.refetch()}
        >
          Check saved observation
        </Button>
      </CollapsibleContent>
    </Collapsible>
  )
}
