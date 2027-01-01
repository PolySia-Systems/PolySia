import {
  attemptsFor,
  grantIssue,
  isScheduled,
  scheduledChecks,
  trialOptions,
  withinGrant,
} from "../model/scope"
import { buyerPageSize } from "@/domain/ranking"
import { useLayoutEffect, useRef, useState } from "react"
import { Alert } from "@/components/ui/alert"
import type { useSample } from "../state/use-sample"
import { Checkbox } from "@/components/ui/checkbox"
import { Label } from "@/components/ui/label"
import { Input } from "@/components/ui/input"
import { FieldSet, FieldLegend, InputField } from "@/components/ui/field"
import type { ResearchTrial } from "../model/markets"
import { Button } from "@/components/ui/button"
import { ChoiceMenu, toolbar } from "@/components/controls"
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible"
import { observationTime } from "@/platform/format/time"
import { ArrowLeft, ArrowRight, History, List, RefreshCw } from "lucide-react"

const orders = {
  seed: "Main list",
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
  const last = Math.max(1, Math.ceil(total / buyerPageSize))
  const pending = d.pending || !!d.uncertain
  return (
    <div className="grid gap-1 min-w-0 max-w-full @max-[57rem]:order-2">
      <div className="flex flex-wrap gap-2 items-center">
        <ChoiceMenu
          label="Outside buyers"
          icon={
            order === "seed" ? (
              <List aria-hidden className="hidden @max-[22.75rem]:block" />
            ) : undefined
          }
          className={
            toolbar.field +
            " before:border before:border-divider before:bg-surface @min-[57rem]:px-3 " +
            (order === "seed"
              ? "@max-[25rem]:px-1.5! @max-[22.75rem]:w-target @max-[22.75rem]:px-1! @max-[22.75rem]:gap-0!"
              : "")
          }
          valueClassName={order === "seed" ? "@max-[22.75rem]:sr-only" : undefined}
          options={orders}
          disabled={pending}
          value={order}
          onChange={(v) => d.browse(v, 1)}
        />
        {last > 1 && (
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
        )}
      </div>
      {order !== "seed" && (
        <p className="text-caption text-muted-foreground">
          {total} of {frame.basis.additional} outside buyers in this view ·{" "}
          {frame.basis.additional - total} excluded. Based on public trades only. Recorded amounts
          may differ.
        </p>
      )}
      {d.pageError && (
        <Alert>
          Could not verify the next page. Previous results retained.
          <Button variant="outline" disabled={d.browsing} onClick={d.retryPage}>
            Retry page
          </Button>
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
const cycleChoices = {
  "1": "Once",
  "2": "Twice · 90 s apart",
  "3": "Every 5 min · 15 min",
  "24": "Hourly · 1 day",
  "4": "Every 2 weeks · 8 weeks",
  "90": "Daily · 90 days",
  "2160": "Hourly · 90 days",
}

function terms(trial: ResearchTrial) {
  return (
    trial.max_runs +
    " local runs maximum · " +
    trial.budget_usd +
    " USD per run · " +
    trial.entry_usd +
    " USD per copy entry · Hold to resolution"
  )
}

function Simulation({ discovery: d }: { discovery: ReturnType<typeof useSample> }) {
  const { limits, setLimits, trial, setTrial, assessment } = d
  const spare = !grantIssue({ ...limits, ...trialOptions })
  return (
    <FieldSet className="gap-2 border-t pt-2">
      <FieldLegend className="sr-only">Local copy test</FieldLegend>
      <Label className="min-h-target">
        <Checkbox
          checked={!!trial}
          disabled={!spare || d.pending || !!d.uncertain || !d.status?.can_start}
          onCheckedChange={(enabled) => {
            if (enabled) {
              setLimits({ ...limits, ...trialOptions })
              setTrial({
                policy: "hold_to_resolution",
                max_runs: 12,
                budget_usd: "50.00",
                entry_usd: "5.00",
              })
            } else setTrial()
          }}
        />
        Simulate copying with local recordings
      </Label>
      <p className="text-caption">
        {spare
          ? "Includes market outcomes and history. "
          : "Increase the attempt limit to enable this test. "}
        Requires recorded fills, balances and quotes. No real funds.
      </p>
      {trial && (
        <>
          <div className="flex flex-wrap items-start gap-3 text-sm">
            <InputField
              name="trial-budget"
              label="Simulated budget per run · USD"
              containerClass="flex-1 basis-44"
              value={trial.budget_usd}
              issue={assessment?.budget}
              onDecimalChange={(budget_usd) => setTrial({ ...trial, budget_usd })}
            />
            <InputField
              name="trial-entry"
              label="Per copy entry · USD"
              containerClass="flex-1 basis-44"
              value={trial.entry_usd}
              issue={assessment?.entry}
              onDecimalChange={(entry_usd) => setTrial({ ...trial, entry_usd })}
            />
            <div className="grid gap-2">
              <span>Local run limit</span>
              <ChoiceMenu<string>
                label="Local run limit"
                options={{ "6": "6 runs", "12": "12 runs", "18": "18 runs", "24": "24 runs" }}
                unavailable={(v) => !withinGrant("runs", Number(v))}
                value={String(trial.max_runs)}
                onChange={(v) => setTrial({ ...trial, max_runs: Number(v) })}
              />
            </div>
          </div>
          <p className="text-caption">
            Each wallet uses up to 3 runs per period. The copy, a share-for-share reference and a
            copy delayed by 1 second hold to resolution. A pass needs a comparable buyer and a later
            period.
          </p>
        </>
      )}
    </FieldSet>
  )
}

function capOptions(units: number, used: number, ceiling: number) {
  const steps =
    units <= 12
      ? Array.from({ length: units + 1 }, (_, n) => n)
      : [
          ...new Set([
            0,
            used,
            ceiling,
            Math.floor(units / 4),
            Math.floor(units / 2),
            Math.floor((3 * units) / 4),
            units,
          ]),
        ].sort((a, b) => a - b)
  return Object.fromEntries(steps.map((n) => [String(n), n + " attempts"]))
}

function Schedule({
  discovery: d,
  format,
}: {
  discovery: ReturnType<typeof useSample>
  format: (ms: number) => string
}) {
  const grant = d.status?.history.find((g) => g.search === d.opened)
  const record = d.record
  if (!grant || !record) return null
  return (
    <div
      role="status"
      className="order-last basis-full text-xs text-muted-foreground tabular-nums py-0.5 @min-[57rem]:order-none @min-[57rem]:basis-auto @min-[57rem]:ps-3 @min-[57rem]:border-s"
    >
      <span className="font-medium">
        Check {record.cycle} · {grant.phase}
      </span>
      {grant.phase !== "complete" && (
        <>
          · {grant.completed}/{grant.cycles} recorded · {grant.used}/{grant.ceiling} attempts
        </>
      )}
      {grant.trial && record.recording && (
        <span className="font-medium">
          {" "}
          · Simulation {record.recording.status} · {grant.runs}/{grant.trial.max_runs} runs
        </span>
      )}
      {grant.phase === "ready" && " · Next " + format(grant.due_ms)}
      {grant.phase === "running" &&
        grant.reason &&
        " Automatic retry due " + format(grant.due_ms) + "."}
      {!grant.closed && grant.phase === "paused" && " Review Scope and limits before resuming."}
      {grant.closed && " History only."}
      {record.overlap === "disjoint" && (
        <span className="text-warning"> · Possible sampling gap</span>
      )}
      {record.overlap === "empty" && " An empty sample prevents checking continuity."}
      {record.late_ms >= 60000 &&
        " Sampled " + Math.floor(record.late_ms / 60000) + " min after the due time."}
    </div>
  )
}

function DatedResult({
  discovery: d,
  format,
}: {
  discovery: ReturnType<typeof useSample>
  format: (ms: number) => string
}) {
  const { record, opened, status } = d
  // A failed read keeps the draft. Every successful read replaces its receipt,
  // even when Latest returns the same cycle. Keep the focused input mounted.
  const [edit, setEdit] = useState<{ record: typeof record; value: string }>()
  const grant = status?.history.find((g) => g.search === opened)
  if (!record || !opened || !grant) return null
  const blocked = d.pending || !!d.uncertain || !grant.available
  const input = record.recording
  return (
    <div className="grid gap-2 text-caption tabular-nums">
      <p role="status">
        Search {status?.positions.get(opened)} · Check {record.cycle} of {grant.completed} recorded
        · {record.new_buyers} new buyers · {record.total_buyers} distinct so far · {record.changed}{" "}
        changed · {record.used} attempts used so far.
        <strong className="block mt-1">
          Current schedule · {grant.phase} · {grant.completed}/{grant.cycles} complete ·{" "}
          {grant.used} spent · cap {grant.ceiling}
        </strong>
        {grant.phase === "ready" && " Next check due " + format(grant.due_ms) + "."}
        {grant.phase === "running" &&
          grant.reason &&
          " Automatic retry due " + format(grant.due_ms) + "."}
        {!grant.closed && grant.phase === "paused" && " Review Scope and limits before resuming."}
        {grant.closed && " History only."}
        {record.overlap === "disjoint" &&
          " No shared trades with the previous check. Activity may be missing."}
        {record.overlap === "empty" && " An empty sample prevents checking continuity."}
        {record.late_ms >= 60000 &&
          " Sampled " + Math.floor(record.late_ms / 60000) + " min after the due time."}
        {grant.trial && input && (
          <span className="block mt-1">
            Local simulation · {grant.runs} of {grant.trial.max_runs} runs used overall. At check{" "}
            {record.cycle} ·{" "}
            {input.status === "complete"
              ? input.tested +
                " tested · " +
                input.incomplete +
                " incomplete · " +
                input.invalid +
                " invalid · " +
                input.limited +
                " over capacity."
              : {
                  incomplete:
                    "Trial incomplete. Check individual wallet evidence before comparing results.",
                  missing: "No recording. Connect a local source before the next check.",
                  clock: "Check the recording period and receipt times.",
                  outside: "No recorded wallets matched this search.",
                  invalid: "Check the recording format, size and access.",
                }[input.status]}
          </span>
        )}
      </p>
      <form
        className="flex flex-wrap gap-2 items-center"
        onSubmit={(e) => {
          e.preventDefault()
          const cycle = Number(new FormData(e.currentTarget).get("cycle"))
          if (!blocked && Number.isInteger(cycle) && cycle > 0 && cycle <= grant.completed)
            void d.check(opened, cycle)
        }}
      >
        <Label>
          Check{" "}
          <Input
            name="cycle"
            className="w-24"
            type="number"
            min={1}
            max={grant.completed}
            required
            value={edit?.record === record ? edit.value : String(record.cycle)}
            onChange={(event) => setEdit({ record, value: event.currentTarget.value })}
            readOnly={d.pending}
            disabled={!!d.uncertain || !grant.available}
          />
        </Label>
        <Button type="submit" variant="outline" disabled={blocked} focusableWhenDisabled>
          Open check
        </Button>
        <Button
          type="button"
          variant="outline"
          disabled={blocked}
          focusableWhenDisabled
          onClick={() => d.check(opened)}
        >
          Latest result
        </Button>
      </form>
    </div>
  )
}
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
              " min" +
              (request.settlements ? " · Include market outcomes" : "")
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
        {request.action === "start" && request.trial && <p>{terms(request.trial)}</p>}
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
  busy,
  zone,
}: {
  discovery: ReturnType<typeof useSample>
  busy: boolean
  zone: string
}) {
  const { limits, status, setLimits } = d
  const scheduled = isScheduled(limits.cycles)
  const noOutcomes = !!grantIssue({ ...limits, settlements: true })
  const [retiring, setRetiring] = useState<string>()
  const attempts = scheduled
    ? Object.fromEntries(
        [3, 4, 5, 6].map((n) => [String(n * limits.cycles), n * limits.cycles + " attempts"])
      )
    : unitChoices
  const blocked = d.pending || !!d.uncertain || d.directoryFailed
  const receipt = d.confirmed?.effect ?? status?.applied
  const latest = status?.history.find((g) => g.search === receipt?.search)
  const recovering = useRef(false)
  const restored = useRef<HTMLDivElement>(null)
  const [open, setOpen] = useState(false)
  const rechecking = useRef(false)
  const disclosure = useRef<HTMLButtonElement>(null)
  const history = useRef<HTMLHeadingElement>(null)
  const visitHistory = useRef(false)
  useLayoutEffect(() => {
    if (!open || !visitHistory.current) return
    visitHistory.current = false
    history.current?.focus()
    history.current?.scrollIntoView({ block: "start" })
  }, [open])
  const compact =
    !!d.sample &&
    !open &&
    !d.uncertain &&
    !d.trial &&
    !limits.settlements &&
    !limits.enrich &&
    limits.cycles === 1
  const quickCheck = compact && !d.record && !d.pending
  const revealResult = useRef(false)
  const failure = useRef<HTMLDivElement>(null)
  useLayoutEffect(() => {
    if (d.error && !d.uncertain) failure.current?.scrollIntoView({ block: "nearest" })
  }, [d.error, d.uncertain])
  useLayoutEffect(() => {
    if (open || !revealResult.current) return
    revealResult.current = false
    const target = disclosure.current
    target?.focus({ preventScroll: true })
    target?.scrollIntoView({ block: "center" })
  }, [open])
  const action = d.confirmed?.action
  const summary = !d.uncertain && receipt && latest && action && action !== "start" && (
    <p role="status" className="text-caption">
      {action === "limit"
        ? "Confirmed cap "
        : action === "resume"
          ? "Confirmed resume · cap "
          : "Confirmed stop · cap "}
      {receipt.ceiling} · {receipt.used} spent at change.{" "}
      {latest.control !== receipt.reference && "A later edit applies. "}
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
      <Schedule discovery={d} format={format} />
      {(!d.record || open || d.uncertain) && (
        <Button
          className={quickCheck ? "order-1 text-muted-foreground" : "order-1"}
          variant={quickCheck ? "ghost" : "default"}
          size={quickCheck ? "icon" : "default"}
          title={quickCheck ? "Check again · one search" : undefined}
          aria-describedby={quickCheck ? "one-check-limit" : undefined}
          disabled={
            blocked ||
            busy ||
            !status?.can_start ||
            !!d.limitIssue ||
            (!!d.trial && !d.assessment?.plan)
          }
          onClick={d.scan}
        >
          {quickCheck ? (
            <>
              <RefreshCw aria-hidden />
              <span className="sr-only">Check again</span>
            </>
          ) : d.pending ? (
            "Checking…"
          ) : scheduled ? (
            (d.record ? "Start or join " : "Start ") +
            limits.cycles +
            " checks" +
            (d.trial ? " with simulation" : "")
          ) : limits.cycles === 2 ? (
            "Start two checks"
          ) : d.record ? (
            "Start new search"
          ) : d.sample ? (
            "Check again"
          ) : (
            "Search once"
          )}
        </Button>
      )}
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
      {!open &&
        !d.uncertain &&
        status &&
        latest &&
        (summary || (action === "start" && !latest.completed)) && (
          <div className="text-caption">
            Search {status.positions.get(latest.search)} · {latest.phase}
            {summary || (
              <p role="status">
                {latest.used} of {latest.ceiling} attempts spent.
                {latest.trial &&
                  " " + latest.runs + " of " + latest.trial.max_runs + " local runs used."}
                {latest.phase === "running" &&
                  latest.reason &&
                  " Automatic retry due " + format(latest.due_ms) + "."}{" "}
                Check progress under Scope and limits.
              </p>
            )}
          </div>
        )}
      {d.error && !d.uncertain && (
        <Alert ref={failure} className="mb-0">
          {d.error.message}{" "}
          {d.record
            ? "Still showing check " + d.record.cycle + "."
            : d.sample && "Previous sample retained."}
          {(!d.status || (d.directoryFailed && !d.status.conflicts.length)) && (
            <Button onClick={() => d.refresh()}>Check search history</Button>
          )}
        </Alert>
      )}
      {!d.sample && !open && !d.uncertain && !!status?.history.length && (
        <Button
          className="order-1"
          variant="outline"
          disabled={d.pending}
          onClick={() => {
            visitHistory.current = true
            setOpen(true)
          }}
        >
          <History aria-hidden /> Search history ({status.history.length})
        </Button>
      )}
      <Collapsible
        className={
          open
            ? "basis-full order-last text-caption"
            : "text-caption order-2 @min-[57rem]:order-none"
        }
        open={open}
        onOpenChange={setOpen}
      >
        <CollapsibleTrigger
          title={
            quickCheck
              ? "Scope and limits · " + limits.units + " attempts · " + limits.minutes + " min"
              : "Scope and limits · History"
          }
          className={
            compact
              ? "min-w-target justify-center gap-1 text-muted-foreground text-xs [&>svg:first-child]:hidden"
              : "min-w-target gap-1.5 text-muted-foreground aria-expanded:text-foreground"
          }
          ref={disclosure}
          disabled={!!d.uncertain && d.pending}
        >
          <span className={compact ? "sr-only" : undefined}>Scope and limits</span>
          {compact ? (
            <>
              <History aria-hidden className="size-4" />
              {d.record ? (
                "History"
              ) : (
                <span id="one-check-limit" className="@max-[36rem]:sr-only">
                  {limits.units} attempts · {limits.minutes} min
                </span>
              )}
            </>
          ) : (
            <>
              {" "}
              · {d.record && "New search · "}
              {limits.units} attempts ·{" "}
              {cycleChoices[String(limits.cycles) as keyof typeof cycleChoices]}
              {!scheduled && " · " + limits.minutes + " min limit"}
              {limits.cycles > 1 && " · Continues after you leave"}
              {limits.settlements && " · Market outcomes"}
              {limits.enrich && " · History"}
              {d.trial &&
                (d.assessment?.plan ? " · " + terms(d.trial) : " · Check simulation amounts")}
              {d.sample &&
                !!status?.history.length &&
                " · Search history (" + status.history.length + ")"}
            </>
          )}
        </CollapsibleTrigger>
        <CollapsibleContent>
          <div className="grid gap-3 pt-2">
            <DatedResult discovery={d} format={format} />
            {d.sample?.discovery && (
              <p className="text-caption">
                {d.sample.source} · Sample order does not indicate skill.{" "}
                {d.sample.discovery.basis.additional} buyers outside both rankings.{" "}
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
                unavailable={(v) => !withinGrant("cycles", Number(v))}
                value={String(limits.cycles) as keyof typeof cycleChoices}
                onChange={(v) => {
                  const cycles = Number(v)
                  d.setTrial()
                  setLimits(
                    isScheduled(cycles)
                      ? {
                          cycles,
                          minutes:
                            cycles === 3
                              ? 15
                              : cycles === 4
                                ? 56 * 1440
                                : cycles === 24
                                  ? 1440
                                  : 129600,
                          units: cycles * 5,
                          enrich: limits.enrich,
                          settlements: limits.settlements,
                        }
                      : {
                          cycles,
                          units: Math.max(
                            scheduled ? 6 : limits.units,
                            attemptsFor(cycles + Number(limits.settlements))
                          ),
                          minutes: scheduled ? 5 : limits.minutes,
                          enrich: false,
                          settlements: limits.settlements,
                        }
                  )
                }}
              />
              <ChoiceMenu<string>
                label="Total public attempts"
                options={attempts}
                unavailable={(v) => !!grantIssue({ ...limits, units: Number(v) })}
                value={String(limits.units)}
                onChange={(v) => setLimits({ ...limits, units: Number(v) })}
              />
              <Label className="min-h-target">
                <Checkbox
                  checked={limits.settlements}
                  disabled={noOutcomes}
                  onCheckedChange={(settlements) => {
                    if (!settlements) d.setTrial()
                    setLimits({ ...limits, settlements })
                  }}
                />
                Include market outcomes
              </Label>
              {scheduled ? (
                <Label className="min-h-target">
                  <Checkbox
                    checked={limits.enrich}
                    disabled={!!grantIssue({ ...limits, enrich: true })}
                    onCheckedChange={(enrich) => {
                      if (!enrich) d.setTrial()
                      setLimits({ ...limits, enrich })
                    }}
                  />
                  Include standing and PnL history
                </Label>
              ) : (
                <ChoiceMenu
                  label="Grant expires in"
                  options={durationChoices}
                  unavailable={(v) => !!grantIssue({ ...limits, minutes: Number(v) })}
                  value={String(limits.minutes) as keyof typeof durationChoices}
                  onChange={(v) => setLimits({ ...limits, minutes: Number(v) })}
                />
              )}
            </div>
            {d.limitIssue && <Alert>{d.limitIssue}</Alert>}
            <p className="text-caption max-w-prose">
              Up to {limits.units} provider attempts including retries. Reusing an available page
              costs no attempt.{" "}
              {noOutcomes
                ? "Increase the allowance to check outcomes. "
                : limits.settlements &&
                  "Spare attempts can check up to 20 markets per check. Unresolved outcomes stay unknown. "}
              {scheduled
                ? "Matching schedules share one limit. History lasts 90 days after expiry. Extra lookups rotate by buyer and need attempts above " +
                  attemptsFor(limits.cycles) +
                  "."
                : "Standing lookups are separate."}
            </p>
            {scheduled ? (
              <Simulation discovery={d} />
            ) : (
              <p className="text-caption">
                Choose a schedule with {scheduledChecks} or more checks to test local copy
                simulations.
              </p>
            )}
            {!!status?.history.length && (
              <div className="divide-y border-y">
                <h3 ref={history} tabIndex={-1} className="py-2 scroll-mt-4">
                  Search history
                </h3>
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
                      {g.settlements && " · Market outcomes"}
                      {g.enrich && " · History"}
                    </strong>
                    {g.trial && (
                      <p>
                        {g.runs} runs used · {terms(g.trial)}
                      </p>
                    )}
                    <p>
                      {g.pages} pages in progress · {Math.max(0, g.ceiling - g.used)}{" "}
                      {g.ceiling - g.used === 1 ? "attempt" : "attempts"} left · Expires{" "}
                      {format(g.expires_ms)}
                    </p>
                    {g.reason && (
                      <p>
                        {g.phase === "running"
                          ? "Read interrupted. Automatic retry due " +
                            format(g.due_ms) +
                            " under this grant."
                          : g.reason === "adjusted" && g.used >= g.ceiling
                            ? "Work paused. No attempts remain under this cap."
                            : (reasons[g.reason] ??
                              "The source could not be verified. Check availability before resuming.")}
                      </p>
                    )}
                    {isScheduled(g.cycles) && (
                      <p>
                        {g.enrich
                          ? "Standing and PnL lookups included."
                          : "Extra public lookups off."}{" "}
                        {g.available &&
                          g.retain_until_ms &&
                          "History until " + format(g.retain_until_ms) + "."}
                      </p>
                    )}
                    {g.phase === "ready" && <p>Next check due {format(g.due_ms)}</p>}
                    <div className="flex flex-wrap gap-2">
                      {g.actions?.includes("limit") && (
                        <ChoiceMenu
                          label={
                            "Pause and change limit for search " + status.positions.get(g.search)
                          }
                          options={capOptions(g.units, g.used, g.ceiling)}
                          disabled={blocked}
                          value={String(g.ceiling)}
                          prefix="Pause and cap · "
                          onChange={(v) => d.limit(g.search, g.generation, Number(v))}
                        />
                      )}
                      <Button
                        variant="outline"
                        disabled={blocked}
                        focusableWhenDisabled
                        onClick={async (event) => {
                          const trigger = event.currentTarget
                          if (!(await d.check(g.search)) || !trigger.isConnected) return
                          if (
                            document.activeElement !== trigger &&
                            document.activeElement !== document.body
                          )
                            return
                          revealResult.current = true
                          setOpen(false)
                        }}
                      >
                        {g.closed && !(isScheduled(g.cycles) && g.available)
                          ? "Check closed grant"
                          : g.available
                            ? "Open dated result"
                            : "Check progress"}
                      </Button>
                      {g.actions?.includes("resume") && (
                        <Button
                          variant="outline"
                          disabled={blocked}
                          onClick={() => d.change("resume", g.search, g.generation)}
                        >
                          Resume within grant
                        </Button>
                      )}
                      {g.actions?.includes("stop") &&
                        (retiring === g.control ? (
                          <div className="grid gap-1">
                            <p>
                              Stop future checks and delete this search’s history? Library bookmarks
                              stay saved.
                              {g.trial && " Recorded simulation journals remain."}
                            </p>
                            <div className="flex flex-wrap gap-2">
                              <Button variant="outline" onClick={() => setRetiring(undefined)}>
                                Cancel
                              </Button>
                              <Button
                                disabled={blocked}
                                onClick={() => {
                                  setRetiring(undefined)
                                  void d.change("stop", g.search, g.generation)
                                }}
                              >
                                Delete search history
                              </Button>
                            </div>
                          </div>
                        ) : (
                          <Button
                            variant="ghost"
                            disabled={blocked}
                            onClick={() =>
                              isScheduled(g.cycles)
                                ? setRetiring(g.control!)
                                : d.change("stop", g.search, g.generation)
                            }
                          >
                            Stop &amp; retire
                          </Button>
                        ))}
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
