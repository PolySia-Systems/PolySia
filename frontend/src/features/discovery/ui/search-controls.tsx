import { useLayoutEffect, useRef } from "react"
import { Alert } from "@/components/ui/alert"
import type { useSample } from "../state/use-sample"
import { Button } from "@/components/ui/button"
import { ChoiceMenu } from "@/components/controls"
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible"
import { observationTime } from "@/platform/format/time"

const unitChoices = { "3": "3 attempts", "6": "6 attempts", "9": "9 attempts", "12": "12 attempts" }
const durationChoices = {
  "3": "3 minutes",
  "5": "5 minutes",
  "15": "15 minutes",
  "30": "30 minutes",
}
const cycleChoices = { "1": "Once", "2": "Twice · 90 s apart" }
const reasons: Record<string, string> = {
  storage: "Storage margin reached. Check the latest backup.",
  adjusted: "Limit changed. Work remains paused until you resume within the original grant.",
  expired: "The grant expired. Start a new search to update it.",
  restored: "The original grant is inactive after restore.",
  limit: "The grant has no remaining time or attempts.",
  stale: "The source is no longer fresh.",
  retired: "No future checks. Saved bookmarks remain in Library.",
  rate_limited: "Provider limit reached. Wait before resuming.",
}
function Unconfirmed({ discovery: d }: { discovery: ReturnType<typeof useSample> }) {
  const request = d.uncertain!
  const original =
    request.action === "start" ? null : d.status?.history.find((g) => g.search === request.search)
  const panel = useRef<HTMLDivElement>(null)
  const verify = useRef<HTMLButtonElement>(null)
  useLayoutEffect(() => {
    if (!d.pending) {
      verify.current?.focus({ preventScroll: true })
      panel.current?.scrollIntoView({ block: "nearest" })
    }
  }, [d.pending, d.error])
  return (
    <Alert ref={panel} className="mb-1 scroll-my-4">
      <div className="grid gap-1">
        <strong>Search request unconfirmed</strong>
        <p>
          {request.action === "start"
            ? request.units +
              " attempts · " +
              request.cycles +
              " check(s) · " +
              request.minutes +
              " min"
            : request.action === "limit"
              ? "Requested cap · " + request.ceiling + " attempts"
              : request.action === "stop"
                ? "Stop requested"
                : "Resume requested"}
          .
          {original &&
            " Last confirmed · " +
              original.used +
              " of " +
              original.units +
              " attempts spent. Current state unknown."}
        </p>
        {d.error && <p>{d.error.message}</p>}
        <p>Checking this receipt uses no public reads.</p>
      </div>
      <Button
        ref={verify}
        disabled={d.pending}
        focusableWhenDisabled
        onClick={() => d.check(request.reference)}
      >
        Check search receipt
      </Button>
      {d.retry && (
        <Button disabled={d.pending} onClick={d.retry}>
          Retry identical request
        </Button>
      )}
    </Alert>
  )
}

export function SearchControls({
  discovery: d,
  zone,
}: {
  discovery: ReturnType<typeof useSample>
  zone: string
}) {
  const { limits, status, setLimits } = d
  const blocked = d.pending || !!d.uncertain
  const format = (ms: number) => observationTime(ms, zone, true)
  return (
    <>
      {" "}
      {d.uncertain && <Unconfirmed discovery={d} />}
      <Collapsible>
        <CollapsibleTrigger>
          Scope and limits · {limits.units} attempts · {limits.cycles === 1 ? "once" : "two checks"}
        </CollapsibleTrigger>
        <CollapsibleContent>
          <div className="grid gap-3 pt-2">
            {d.sample?.discovery && (
              <p className="text-caption">
                {d.sample.discovery.basis.boards
                  .map(
                    (b) =>
                      b.size +
                      " " +
                      (b.period === "week" ? "weekly" : "all-time") +
                      " at " +
                      observationTime(b.observed_at, zone, true)
                  )
                  .join(" · ")}{" "}
                · {d.sample.discovery.basis.overlap} on both boards.{" "}
                {d.sample.discovery.basis.rejected} records excluded. Trades sampled{" "}
                {observationTime(d.sample.discovery.basis.observed_at, zone, true)}. Partial
                history. Unseen activity is unknown.
              </p>
            )}
            <div className="flex flex-wrap gap-2">
              <ChoiceMenu
                label="Cycles"
                options={cycleChoices}
                value={String(limits.cycles) as keyof typeof cycleChoices}
                onChange={(v) =>
                  setLimits({
                    ...limits,
                    cycles: v === "1" ? 1 : 2,
                    units: Math.max(Number(v) * 3, limits.units),
                  })
                }
              />
              <ChoiceMenu
                label="Total public attempts"
                options={unitChoices}
                unavailable={(v) => Number(v) < limits.cycles * 3}
                value={String(limits.units) as keyof typeof unitChoices}
                onChange={(v) => setLimits({ ...limits, units: Number(v) })}
              />
              <ChoiceMenu
                label="Grant expires in"
                options={durationChoices}
                value={String(limits.minutes) as keyof typeof durationChoices}
                onChange={(v) => setLimits({ ...limits, minutes: Number(v) })}
              />
            </div>
            <p className="text-caption">
              Up to {limits.units} provider attempts including retries. Reusing an available page
              costs no attempt. A second check can continue after leaving. Standing lookups are
              separate.
            </p>
            {!!status?.history.length && (
              <div className="divide-y border-y">
                {status.history.map((g, i) => (
                  <div key={g.search} className="grid gap-1 py-2 text-caption">
                    <strong>
                      {d.uncertain && "Last confirmed · "}
                      {!g.current && "Historical · "}Search {status.history.length - i} · {g.phase}{" "}
                      · {g.completed}/{g.cycles} complete · {g.used} of {g.units} attempts
                    </strong>
                    <p>
                      {g.pages} pages in progress · {Math.max(0, g.ceiling - g.used)} attempts left
                      · Expires {format(g.expires_ms)}
                    </p>
                    {g.reason && (
                      <p>
                        {reasons[g.reason] ??
                          "The source could not be verified. Check availability before resuming."}
                      </p>
                    )}
                    {g.phase === "ready" && <p>Next check due {format(g.due_ms)}</p>}
                    <div className="flex flex-wrap gap-2">
                      {g.current &&
                        g.expires_ms > status.now_ms &&
                        g.phase !== "complete" &&
                        g.phase !== "stopped" && (
                          <ChoiceMenu
                            label={
                              "Pause and change limit for search " + (status.history.length - i)
                            }
                            options={Object.fromEntries(
                              Array.from({ length: g.units + 1 }, (_, n) => [
                                String(n),
                                n + " attempts",
                              ])
                            )}
                            disabled={blocked}
                            value={String(g.ceiling)}
                            prefix="Pause and cap · "
                            onChange={(v) => d.limit(g.search, g.generation, Number(v))}
                          />
                        )}
                      <Button
                        variant="outline"
                        disabled={blocked}
                        onClick={() => d.check(g.search)}
                      >
                        {!g.current || g.expires_ms <= status.now_ms
                          ? "Check closed grant"
                          : g.available
                            ? "Open dated result"
                            : "Check progress"}
                      </Button>
                      {g.current && g.resumable && (
                        <Button
                          variant="outline"
                          disabled={blocked}
                          onClick={() => d.change("resume", g.search, g.generation)}
                        >
                          Resume within grant
                        </Button>
                      )}
                      {g.current && g.phase !== "stopped" && (
                        <Button
                          variant="ghost"
                          disabled={blocked}
                          onClick={() => d.change("stop", g.search, g.generation)}
                        >
                          Stop &amp; retire
                        </Button>
                      )}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </CollapsibleContent>
      </Collapsible>
    </>
  )
}
