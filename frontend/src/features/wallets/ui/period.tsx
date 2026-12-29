import { CalendarRange, Download, FileChartColumn } from "lucide-react"
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group"
import { useCallback, useLayoutEffect, useRef, useState } from "react"
import { InputField } from "@/components/ui/field"
import { Button } from "@/components/ui/button"
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible"
import { utc } from "@/platform/format/time"
import { download } from "@/platform/format/download"
import { activityFile, civil, sameActivity, seconds } from "@/domain/activity"
import type { useAccount } from "../state/use-connections"
import { MetricValue } from "@/financial/values"
import type { AccountArea } from "./permission-layout"
import { PeriodReport } from "./period-report"

type Read = NonNullable<ReturnType<typeof useAccount>["period"]>
type Evidence = Awaited<ReturnType<Read>>
// Only editable UTC boundaries and the editor mode survive temporary revalidation.
export function usePeriodDates(through?: string) {
  const limit = through ? Math.floor(Date.parse(through) / 1000) + 1 : undefined
  const [dates, setDates] = useState<{ start: string; end: string }>()
  const [custom, setCustom] = useState(false)
  if (!dates && limit) setDates({ start: civil(limit - 86400), end: civil(limit) })
  return { dates, setDates, custom, setCustom }
}
export function Period({
  editor,
  through,
  snapshot,
  read,
  area,
  label,
  open,
  retry,
  refreshing,
}: {
  editor: ReturnType<typeof usePeriodDates>
  through: string | undefined
  snapshot: string | undefined
  read: Read | undefined
  area: AccountArea
  label: string
  open: () => void
  retry: () => unknown
  refreshing: boolean
}) {
  const [query, filter] = useState<string>()
  const search = (query ?? "").trim().toLowerCase()
  const panel = useRef<HTMLDivElement>(null)
  const inReport = area === "reports"
  const limit = through ? Math.floor(Date.parse(through) / 1000) + 1 : undefined
  const { dates, setDates, custom, setCustom } = editor
  const { start = "", end = "" } = dates ?? {}
  const a = seconds(start),
    b = seconds(end)
  const valid =
    Number.isSafeInteger(a) &&
    Number.isSafeInteger(b) &&
    a > 0 &&
    limit !== undefined &&
    b <= limit &&
    b > a &&
    b - a <= 31 * 86400 &&
    search.length <= 64
  const [review, show] = useState<Evidence>()
  const [message, say] = useState("")
  const [busy, wait] = useState(false)
  const pending = useRef<AbortController | null>(null)
  const reviewButton = useRef<HTMLButtonElement>(null)
  const restoreFocus = useCallback((panel: HTMLDivElement | null) => {
    if (!panel) return
    return () => {
      if (panel.contains(document.activeElement)) reviewButton.current?.focus()
    }
  }, [])
  // Keep the chosen UTC boundaries when history advances. Only the evidence expires.
  const scope = JSON.stringify([snapshot, !!read, start, end, search])
  const [last, remember] = useState({ scope, snapshot })
  if (last.scope !== scope) {
    remember({ scope, snapshot })
    show(undefined)
    say(
      !review && !busy
        ? ""
        : last.snapshot !== snapshot
          ? "Wallet history changed. Review the period again."
          : "Dates or filter changed. Review the period again."
    )
    wait(false)
  }
  useLayoutEffect(() => () => pending.current?.abort(), [scope, inReport])
  if (!inReport && busy) {
    wait(false)
    say("")
  }
  useLayoutEffect(() => {
    if (review && reviewButton.current && document.activeElement === reviewButton.current) {
      panel.current?.scrollIntoView({ block: "start", behavior: "instant" })
    }
  }, [review])
  useLayoutEffect(() => {
    if (!review) return
    const timeout = setTimeout(
      () => {
        show(undefined)
        say("The observation expired. Review the same period again.")
      },
      Math.max(0, review.until - performance.now())
    )
    return () => clearTimeout(timeout)
  }, [review])
  async function fetchPeriod(format?: "csv" | "json") {
    if (!inReport || !read || !valid || busy) return
    const controller = new AbortController()
    pending.current = controller
    const { signal } = controller
    wait(true)
    say("Checking access and activity…")
    try {
      const latest = await read(a, b, search, signal)
      signal.throwIfAborted()
      if (!format) {
        show(latest)
        say("")
        return
      }
      if (!review || review.until <= performance.now() || !sameActivity(latest.data, review.data)) {
        show(undefined)
        say("Activity or coverage changed. Review the period again.")
        return
      }
      const file = activityFile(review.data, format)
      signal.throwIfAborted()
      if (Math.min(latest.until, review.until) <= performance.now()) throw Error()
      download(file, "polysia-activity." + format)
      say("Private file prepared. Keep it safe after removing the account.")
    } catch {
      if (!signal.aborted) {
        show(undefined)
        say(
          (format ? "No file created." : "Period unavailable.") +
            " Check access and refresh history, or choose a shorter period."
        )
      }
    } finally {
      if (!signal.aborted) wait(false)
    }
  }
  const days = [1, 7, 30].find((n) => b === limit && b - a === n * 86400)
  const range = review?.data.report.interval
  const status = read ? message : "Review paused until wallet history refreshes successfully."
  if (area === "overview") {
    const report = review?.data.report
    const net = report?.valuation?.net_usdc ?? report?.cash?.income_usdc
    return (
      <div className="flex items-center justify-between gap-3 flex-wrap text-sm">
        <div className="grid gap-1">
          <h3>Financial report</h3>
          {report && range ? (
            <>
              <div className="text-muted-foreground">
                {civil(range.start).replace("T", " ")} to {civil(range.end).replace("T", " ")} UTC
                {search && (
                  <>
                    {" "}
                    · Filtered by <bdi>{search}</bdi>
                  </>
                )}
              </div>
              {net != null ? (
                <strong>
                  {report.valuation ? "Net change" : "Cash income"} after external flows ·{" "}
                  <MetricValue kind="change" value={net} /> USDC
                </strong>
              ) : (
                "Reported amounts only. Net performance is unavailable."
              )}
            </>
          ) : (
            <p className="text-muted-foreground">
              {status || "Separate deposits and withdrawals from your result for a chosen period."}
            </p>
          )}
        </div>
        <Button variant="outline" onClick={open}>
          <FileChartColumn aria-hidden />
          {report ? "Explain this result" : "Open report"}
        </Button>
      </div>
    )
  }
  if (!inReport) return null
  return (
    <div ref={panel} className="@container min-w-0 text-sm wrap-anywhere scroll-mt-3">
      <div className="flex flex-wrap items-baseline justify-between gap-2 mb-3">
        <h3 className="text-lg">Financial report</h3>
        <strong>
          <bdi>{label}</bdi> · Wallet history
        </strong>
      </div>
      <Collapsible open={custom} onOpenChange={setCustom} className="grid gap-3">
        <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
          <ToggleGroup
            aria-label="Period ending at the last observation"
            className="@max-[35rem]:w-full"
            value={days ? [String(days)] : []}
            onValueChange={([choice]) => {
              if (choice && limit) {
                setDates({ start: civil(limit - Number(choice) * 86400), end: civil(limit) })
                setCustom(false)
              }
            }}
          >
            {[1, 7, 30].map((n) => (
              <ToggleGroupItem
                key={n}
                value={String(n)}
                aria-disabled={!limit}
                className="px-3 aria-disabled:opacity-50 data-pressed:inset-ring data-pressed:inset-ring-primary"
              >
                {n === 1 ? "24 hours" : n + " days"}
              </ToggleGroupItem>
            ))}
          </ToggleGroup>
          <CollapsibleTrigger className="text-primary">Custom dates</CollapsibleTrigger>
          <Button
            className="ms-auto"
            variant="ghost"
            aria-expanded={query !== undefined}
            onClick={() => filter(query === undefined ? "" : undefined)}
          >
            {query === undefined ? "Filter report" : "Clear report filter"}
          </Button>
        </div>
        <CollapsibleContent className="grid gap-3 @min-[38rem]:grid-cols-2">
          <InputField
            name="period-start"
            label="From · UTC inclusive"
            type="datetime-local"
            step="1"
            value={start}
            onChange={(e) => setDates({ start: e.target.value, end })}
          />
          <InputField
            name="period-end"
            label="Until · UTC exclusive"
            type="datetime-local"
            step="1"
            value={end}
            onChange={(e) => setDates({ start, end: e.target.value })}
          />
        </CollapsibleContent>
        {query !== undefined && (
          <InputField
            name="report-filter"
            label="Filter report records only"
            value={query}
            onChange={(e) => filter(e.target.value)}
          />
        )}
        {through && !valid && (
          <p role="alert" className="text-destructive">
            {search.length > 64
              ? "Shorten the report filter to 64 characters or fewer."
              : "Choose a start before the end, within 31 days. The last observation is the limit."}
          </p>
        )}
        {(!custom || range) && valid && (
          <p className="flex flex-wrap items-center gap-x-3 gap-y-1 text-muted-foreground">
            <span>From {civil(range?.start ?? a).replace("T", " ")} UTC inclusive</span>
            <span>Until {civil(range?.end ?? b).replace("T", " ")} UTC exclusive</span>
          </p>
        )}
        {through && (!range || custom) && (
          <p className="text-muted-foreground">
            Up to 31 days and 512 wallet record versions · Through{" "}
            <span className="inline-block max-w-full">{utc(through)}</span>
          </p>
        )}
        {search && (
          <p className="font-medium">
            Filter applied · <bdi>{search}</bdi>
          </p>
        )}
        <div className="flex flex-wrap items-center gap-2">
          <Button
            ref={reviewButton}
            disabled={!read || !valid || busy}
            focusableWhenDisabled
            onClick={() => void fetchPeriod()}
          >
            <CalendarRange aria-hidden />
            Review period
          </Button>
          {!read && (
            <Button variant="outline" disabled={refreshing} onClick={() => void retry()}>
              {refreshing ? "Checking history…" : "Retry history"}
            </Button>
          )}
          <p
            role="status"
            className={
              !status ? "sr-only" : busy || review ? "font-medium" : "font-medium text-warning"
            }
          >
            {status ||
              (review &&
                (review.data.report.complete ? "Period checked." : "Partial wallet coverage."))}
          </p>
        </div>
      </Collapsible>
      {review && (
        <PeriodReport data={review.data} ref={restoreFocus}>
          <Collapsible className="min-w-0">
            <CollapsibleTrigger className="text-primary">
              <Download aria-hidden className="size-4 shrink-0" />
              Download reviewed period
            </CollapsibleTrigger>
            <CollapsibleContent className="grid gap-3 pb-3">
              <p className="text-muted-foreground max-w-prose">
                Private files. Each download rechecks the reviewed evidence. JSON keeps exact source
                values. CSV adds a text prefix for spreadsheet import.
              </p>
              <div
                role="group"
                aria-label="Period download format"
                className="flex gap-2 flex-wrap"
              >
                <Button
                  disabled={busy}
                  focusableWhenDisabled
                  onClick={() => void fetchPeriod("json")}
                >
                  Download period JSON
                </Button>
                <Button
                  variant="outline"
                  disabled={busy}
                  focusableWhenDisabled
                  onClick={() => void fetchPeriod("csv")}
                >
                  Download period CSV
                </Button>
              </div>
            </CollapsibleContent>
          </Collapsible>
        </PeriodReport>
      )}
    </div>
  )
}
