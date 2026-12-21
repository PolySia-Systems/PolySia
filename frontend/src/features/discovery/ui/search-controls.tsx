import { useLayoutEffect, useRef, useState } from "react"
import { Alert } from "@/components/ui/alert"
import type { useSample } from "../state/use-sample"
import { Button } from "@/components/ui/button"
import { ChoiceMenu } from "@/components/controls"
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible"
import { observationTime } from "@/platform/format/time"
import { ArrowLeft, ArrowRight } from "lucide-react"

const orders = {
  seed: "Sample order",
  sparse: "One event only",
  light: "Last buy over 7 days ago",
  small: "Lowest average bought per market",
  days: "Most active days",
  markets: "Most markets traded",
}
export function BuyerPages({ discovery: d }: { discovery: ReturnType<typeof useSample> }) {
  const frame = d.sample?.discovery
  if (!frame || !frame.basis.additional) return null
  const { order, page, total } = frame.window
  const last = Math.max(1, Math.ceil(total / 12))
  const pending = d.pending || !!d.uncertain
  return (
    <div className="space-y-2">
      <div className="flex flex-wrap gap-2 items-center">
        <ChoiceMenu
          label="Outside buyers"
          options={orders}
          disabled={pending}
          value={order}
          onChange={(v) => d.browse(v, 1)}
        />
        <div className="flex gap-2 items-center">
          <Button
            size="icon"
            variant="outline"
            aria-label="Previous buyers"
            disabled={pending || page <= 1}
            onClick={() => d.browse(order, page - 1)}
          >
            <ArrowLeft />
          </Button>
          <span aria-live="polite" className="text-caption tabular-nums">
            {d.browsing ? "Loading…" : "Page " + page + " of " + last}
          </span>
          <Button
            size="icon"
            variant="outline"
            aria-label="Next buyers"
            disabled={pending || page >= last}
            onClick={() => d.browse(order, page + 1)}
          >
            <ArrowRight />
          </Button>
        </div>
      </div>
      <p className="text-caption text-muted-foreground">
        {total} of {frame.basis.additional} outside buyers in this view ·{" "}
        {frame.basis.additional - total} excluded.
        {order === "seed"
          ? " Fixed order, independent of profit."
          : " Based on observed trades only."}
      </p>
      {d.pageError && (
        <Alert>
          Could not verify the next page. Previous results retained.
          <Button variant="outline" onClick={() => d.browse("seed", 1)}>
            Back to first sample page
          </Button>
        </Alert>
      )}
    </div>
  )
}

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
  adjusted: "Limit changed. Work is paused.",
  expired: "The grant expired. Start a new search to update it.",
  restored: "The original grant is inactive after restore.",
  limit: "The grant has no remaining time or attempts.",
  stale: "The source is no longer fresh.",
  retired: "No future checks. Saved bookmarks remain in Library.",
  rate_limited: "Provider limit reached. Wait before resuming.",
}
function Unconfirmed({
  discovery: d,
  reveal,
}: {
  discovery: ReturnType<typeof useSample>
  reveal: () => void
}) {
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
        onClick={() => {
          reveal()
          void d.check(request.reference)
        }}
      >
        Check search receipt
      </Button>
      {d.retry && (
        <Button
          disabled={d.pending}
          onClick={() => {
            reveal()
            void d.retry?.()
          }}
        >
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
  const blocked = d.pending || !!d.uncertain || d.directoryFailed
  const receipt = d.confirmed?.effect ?? status?.applied
  const latest = status?.history.find((g) => g.search === receipt?.search)
  const recovering = useRef(false)
  const restored = useRef<HTMLDivElement>(null)
  const [open, setOpen] = useState(false)
  const rechecking = useRef(false)
  const disclosure = useRef<HTMLButtonElement>(null)
  const action = d.confirmed?.action
  const summary = !d.uncertain && receipt && latest && action && action !== "start" && (
    <p role="status" className="text-caption">
      {action === "limit"
        ? "Confirmed cap "
        : action === "resume"
          ? "Confirmed resume · cap "
          : "Confirmed stop · cap "}
      {receipt.ceiling} · {receipt.used} spent at change.{" "}
      {latest.last_change.reference !== receipt.reference && "A later edit applies. "}
      Current cap {latest.ceiling} · {latest.used} spent.
    </p>
  )
  useLayoutEffect(() => {
    if (rechecking.current && !d.pending && !status?.conflicts.length && !d.directoryFailed) {
      rechecking.current = false
      const target = open && restored.current ? restored.current : disclosure.current
      target?.focus({ preventScroll: true })
      target?.scrollIntoView({ block: "nearest" })
    }
    if (d.uncertain) recovering.current = true
    else if (recovering.current && !d.pending && latest) {
      recovering.current = false
      restored.current?.focus({ preventScroll: true })
      restored.current?.scrollIntoView({ block: "center" })
    }
  }, [d.uncertain, d.pending, latest, status, d.directoryFailed, open])
  const format = (ms: number) => observationTime(ms, zone, true)
  return (
    <>
      {" "}
      {d.uncertain && <Unconfirmed discovery={d} reveal={() => setOpen(true)} />}
      {!d.uncertain && !!status?.conflicts.length && (
        <Alert className="mb-1">
          <div className="grid gap-1">
            <strong>Search history conflicts with the receipt</strong>
            {status.conflicts.map(({ search, receipt }) => (
              <p key={search} className="tabular-nums">
                Search {status.positions.get(search)} ·{" "}
                {receipt && (
                  <>
                    Confirmed{" "}
                    {receipt.action === "resume"
                      ? "resume · "
                      : receipt.action === "stop"
                        ? "stop · "
                        : ""}
                    cap {receipt.effect.ceiling} · {receipt.effect.used} spent at change.{" "}
                  </>
                )}
                Current allowance unknown. Controls unavailable.
              </p>
            ))}
          </div>
          <Button
            variant="outline"
            disabled={d.pending}
            focusableWhenDisabled
            onClick={() => {
              rechecking.current = true
              void d.refresh()
            }}
          >
            Check search history
          </Button>
        </Alert>
      )}
      {!open && summary && status && latest && (
        <div className="text-caption">
          Search {status.positions.get(latest.search)} · {latest.phase}
          {summary}
        </div>
      )}
      <Collapsible open={open} onOpenChange={setOpen}>
        <CollapsibleTrigger ref={disclosure} disabled={!!d.uncertain && d.pending}>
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
                {status.history.map((g) => (
                  <div
                    key={g.search}
                    className="grid gap-1 py-2 text-caption scroll-my-4"
                    role="group"
                    aria-label={"Search allowance " + status.positions.get(g.search)}
                    tabIndex={-1}
                    ref={g === latest ? restored : undefined}
                  >
                    {open && g === latest && summary}
                    <strong>
                      {d.uncertain && "Last confirmed · "}
                      {!g.current && "Historical · "}Search {status.positions.get(g.search)} ·{" "}
                      {g.phase} · {g.completed}/{g.cycles} complete · {g.used} of {g.units} attempts
                    </strong>
                    <p>
                      {g.pages} pages in progress · {Math.max(0, g.ceiling - g.used)} attempts left
                      · Expires {format(g.expires_ms)}
                    </p>
                    {g.reason && (
                      <p>
                        {g.reason === "adjusted" && g.used >= g.ceiling
                          ? "Work paused. No attempts remain under this cap."
                          : (reasons[g.reason] ??
                            "The source could not be verified. Check availability before resuming.")}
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
                              "Pause and change limit for search " + status.positions.get(g.search)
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
