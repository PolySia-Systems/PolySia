import { useControlActivity, type ControlActivity } from "./state/use-controls"
import { ControlNotices } from "@/workspace/control-notices"
import { useState } from "react"
import { ArrowLeft, ArrowRight, RefreshCw, Radio } from "lucide-react"
import { ExportReport, ExactEvidence } from "@/financial/report"
import { Button } from "@/components/ui/button"
import { ReadFailure } from "@/components/controls"
import { Input } from "@/components/ui/input"
import { Alert } from "@/components/ui/alert"
import { policies } from "@/domain/strategy"
import { useDirectory, useReport } from "./state/use-report"
import { Controls } from "./ui/controls"
import { Journal, utc } from "./ui/journal"

type Browse = {
  directory?: { pages: string[]; filter: string }
  remember: (view: { pages: string[]; filter: string }) => void
}
function Directory({ open, directory, remember }: Browse & { open: (id: string) => void }) {
  const [pages, savePages] = useState<string[]>(directory?.pages ?? [])
  const [text, saveText] = useState(directory?.filter ?? "")
  function filter(value: string) {
    saveText(value)
    remember({ pages, filter: value })
  }
  function setPages(value: string[]) {
    savePages(value)
    remember({ pages: value, filter: text })
  }
  const list = useDirectory(pages.at(-1))
  const data = list.data
  const lookup = text.trim().toLowerCase()
  const exactId = /^[a-f0-9]{8}(-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(lookup)
  const matches = data?.runs.filter((r) =>
    [r.leader, r.name, r.id].some((value) => value.toLowerCase().includes(lookup))
  )
  return (
    <div className="grid gap-5">
      <h1>Independent Shadow</h1>
      <p>Each simulation has its own cash. Open one to check decisions and monitoring.</p>
      <Input
        className="max-w-md"
        type="search"
        aria-label="Filter this page"
        placeholder="Find by name, run ID or wallet on this page"
        value={text}
        onChange={(e) => filter(e.target.value)}
      />
      {list.error && <ReadFailure error={list.error} retry={() => list.refetch()} />}
      {list.isPending && <p role="status">Reading simulations…</p>}
      {data && !matches?.length && (
        <p>
          {text
            ? "No match on this page."
            : "No simulations here. Open a saved draft in Builder to review it."}
        </p>
      )}
      {exactId && !list.isPending && !matches?.some((r) => r.id === lookup) && (
        <Button
          id={"row-" + lookup}
          variant="outline"
          className="justify-self-start whitespace-normal"
          onClick={() => open(lookup)}
        >
          Open by exact run ID
        </Button>
      )}
      <div className="grid gap-3">
        {matches?.map((r) => (
          <button
            key={r.id}
            id={"row-" + r.id}
            onClick={() => open(r.id)}
            className="flex items-center justify-between gap-3 text-start rounded-panel border bg-surface p-5 hover:border-primary wrap-anywhere"
          >
            <span className="grid gap-1">
              <strong>
                {r.name} · {r.source === "public" ? "Public reading" : "Recorded"}
              </strong>
              <span className="text-sm">
                {r.paused ? "Entries paused" : "Entries enabled"} {r.gap ? " · Coverage gap" : ""} ·
                Started {utc(r.started_ms)}
              </span>
              <bdi className="text-caption text-muted-foreground">Run {r.id}</bdi>
            </span>
            <ArrowRight aria-hidden className="rtl:-scale-x-100 shrink-0 size-5" />
          </button>
        ))}
      </div>
      <div className="flex gap-2">
        {pages.length > 0 && (
          <Button variant="outline" onClick={() => setPages(pages.slice(0, -1))}>
            Previous page
          </Button>
        )}
        {data?.next_cursor && (
          <Button variant="outline" onClick={() => setPages([...pages, data.next_cursor!])}>
            Next page
          </Button>
        )}
      </div>
    </div>
  )
}

function Detail({ id, activity }: { id: string; activity: ControlActivity }) {
  const [dates, setDates] = useState<{ from: string; through: string }>()
  const [dateError, setDateError] = useState("")
  const all = useReport(id)
  const result = useReport(id, dates, !!dates)
  const report = (dates && result.data) || all.data
  const active = dates ? result : all
  const now = report && ("period" in report ? report.snapshot_at_export : report)
  if (!report || !now)
    return all.error ? (
      <ReadFailure error={all.error} retry={() => all.refetch()} />
    ) : (
      <p role="status">Reading decisions and cash…</p>
    )
  const { config, state, entry_capacity: capacity } = now
  const cash = now.spendable_usd
  const draft = config.draft
  const short = capacity.cash_allowances === 0
  return (
    <div className="grid gap-6 @max-[36rem]:gap-4 wrap-anywhere">
      {active.error && <ReadFailure error={active.error} retained retry={() => active.refetch()} />}
      {dates && !result.data && (
        <p role="status">
          {result.isFetching ? "Reading period…" : "Period unavailable."} Showing lifetime evidence.
        </p>
      )}
      <div className="flex items-start justify-between gap-3 flex-wrap">
        <div>
          <p className="text-sm text-muted-foreground mb-1">Independent Shadow · Simulation only</p>
          <h1>
            {draft?.name ?? "Independent simulation"}{" "}
            {draft && (
              <span className="text-muted-foreground text-lg tracking-normal font-medium">
                · Frozen revision {draft.revision}
              </span>
            )}
          </h1>
        </div>
        <Button variant="outline" disabled={active.isFetching} onClick={() => active.refetch()}>
          <RefreshCw aria-hidden />
          Refresh
        </Button>
      </div>
      <section className="rounded-panel border bg-surface p-6 @max-[36rem]:p-4 grid grid-cols-[1fr_1.2fr_1fr] @max-[49rem]:grid-cols-1 gap-5 @max-[36rem]:gap-3 items-center">
        <div>
          <p className="text-sm font-medium text-muted-foreground">
            {active.error
              ? "Last verified available cash"
              : "period" in report
                ? "Available at export"
                : "Available now"}{" "}
            · Simulated USD
          </p>
          <p className="text-4xl font-semibold tracking-tight tabular-nums mt-1">
            <bdi>{cash}</bdi>
          </p>
          <p className="text-caption text-muted-foreground mt-1">
            {state.reserved} reserved · {now.pending_settlement_usd} awaiting settlement
          </p>
        </div>
        <div className="text-sm">
          <h2 className="mb-1">
            {capacity.hold
              ? "Entry hold · " + capacity.hold
              : short
                ? "Below the entry amount"
                : !capacity.remaining_approvals
                  ? "Entry limit reached"
                  : "Cash available for entries"}
          </h2>
          <p>
            Each buy needs {config.entry} simulated USD.
            {short ? " A smaller buy is not allowed." : " Other rules still apply."}
          </p>
        </div>
        <div className="text-sm border-s ps-5 @max-[49rem]:border-s-0 @max-[49rem]:ps-0">
          <p className="flex gap-2 items-center font-semibold">
            <Radio className="size-4 shrink-0" aria-hidden />
            {config.source === "replay"
              ? "Recorded replay"
              : state.supervised
                ? "Monitoring enabled"
                : "Monitoring off"}
          </p>
          <p className="mt-1 text-muted-foreground">
            {state.paused ? "Entries paused" : "Entries enabled"} ·{" "}
            {state.last_poll_ms ? "Last poll " + utc(state.last_poll_ms) : "No poll recorded"}
          </p>
        </div>
      </section>
      {!("period" in report) && (
        <Controls
          activity={activity}
          run={report}
          blocked={!!all.error || all.isFetching || all.isPaused}
        />
      )}
      {state.gap && <Alert>Observation gap. Check the journal before relying on coverage.</Alert>}
      {"period" in report && (
        <p className="font-medium">
          Journal · {report.period.first_utc} through {report.period.last_utc} UTC · Balances above
          are at export
        </p>
      )}
      <Journal key={"period" in report ? JSON.stringify(dates) : "lifetime"} report={report} />
      <details className="border-t text-sm">
        <summary className="min-h-target cursor-pointer py-3 font-medium">
          Frozen terms & coverage
        </summary>
        <p>
          {policies[config.policy]} · Starting budget {config.budget} simulated USD · Fees paid{" "}
          {state.fees} USD
        </p>
        <p>
          {config.fee_model} · {config.settlement_model}
        </p>
        <p>{now.valuation}</p>
        <p>
          Wallet <bdi>{config.leader}</bdi>
        </p>
        <p>Run {report.run}</p>
        {draft && (
          <p>
            Draft {draft.id} · revision {draft.revision}
          </p>
        )}
        <p>
          Simulation started {utc(config.start_ms)} · Engine {config.engine_version}
        </p>
        <p>
          Lifetime observations {now.observation_coverage.recorded_observations} · Declared gaps{" "}
          {now.observation_coverage.gap_declarations}
        </p>
      </details>
      <ExactEvidence
        value={{
          coverage: now.observation_coverage,
          scenarios: now.settlement_scenarios,
          holdings: state.lots,
          disputes: state.disputes,
          pending: state.pending,
        }}
        title="Coverage, holdings and settlement scenarios"
      />
      <ExportReport
        value={report}
        label={"period" in report ? "independent-period" : "independent-lifetime"}
      />
      <form
        className="grid gap-3"
        onSubmit={(e) => {
          e.preventDefault()
          const form = new FormData(e.currentTarget)
          const from = String(form.get("from")),
            through = String(form.get("through"))
          if (from > through) {
            setDateError("Choose an end date on or after the start. The report has not changed.")
            return
          }
          setDateError("")
          setDates({ from, through })
        }}
      >
        <h2>UTC report</h2>
        {dateError && <Alert>{dateError}</Alert>}
        <div className="flex flex-wrap gap-3 items-end text-sm">
          <label>
            From
            <Input name="from" type="date" defaultValue={dates?.from} required />
          </label>
          <label>
            Through
            <Input name="through" type="date" defaultValue={dates?.through} required />
          </label>
          <Button variant="outline" type="submit">
            Show period
          </Button>
          {(dates || dateError) && (
            <Button
              variant="outline"
              type="button"
              onClick={() => {
                setDates(undefined)
                setDateError("")
              }}
            >
              Lifetime
            </Button>
          )}
        </div>
        {"period" in report && (
          <p>
            From {report.period.first_utc} through {report.period.last_utc} UTC · Opening cash{" "}
            {report.period.opening?.cash_usd ?? "unknown"} · Closing cash{" "}
            {report.period.closing?.cash_usd ?? "unknown"} simulated USD · Exported{" "}
            {report.period.exported_at_utc}
          </p>
        )}
      </form>
    </div>
  )
}
export default function Independent({
  active,
  visit,
  id,
  open,
  back,
  fromBuilder,
  fromOperations,
  directory,
  remember,
}: Browse & {
  active: boolean
  visit: string
  id?: string
  open: (id: string) => void
  back: () => void
  fromBuilder: boolean
  fromOperations: boolean
}) {
  const activity = useControlActivity()
  return (
    <>
      <ControlNotices activity={activity} visible={id} mode="Independent" open={open} />
      {active &&
        (!id ? (
          <Directory key={visit} open={open} directory={directory} remember={remember} />
        ) : (
          <div className="max-w-6xl mx-auto">
            <Button variant="ghost" className="mb-3" onClick={back}>
              <ArrowLeft className="rtl:-scale-x-100" aria-hidden />
              Back to {fromBuilder ? "Builder" : fromOperations ? "Operations" : "simulations"}
            </Button>
            <Detail key={visit} id={id} activity={activity} />
          </div>
        ))}
    </>
  )
}
