import { Collapsible, CollapsibleTrigger, CollapsibleContent } from "@/components/ui/collapsible"
import type { VisitLink } from "@/workspace/navigation"
import { PageHeading } from "@/workspace/page-tools"
import { walletSet } from "@/domain/wallet"
import { WalletAddress, WalletReference } from "@/financial/identity"
import { MetricValue } from "@/financial/values"
import { formatDecimal } from "@/financial/decimal"
import { utc } from "@/platform/format/time"
import { Card } from "@/components/ui/card"
import { useControlActivity, type ControlActivity } from "./state/use-controls"
import { ControlNotices } from "@/workspace/control-notices"
import { useRef, useState } from "react"
import {
  ArrowLeft,
  ArrowRight,
  RefreshCw,
  Radio,
  PauseCircle,
  CircleDashed,
  History,
  FlaskConical,
  TriangleAlert,
} from "lucide-react"
import {
  ExportReport,
  OfflineReport,
  ReadInterruption,
  ExactEvidence,
  PeriodForm,
  Coverage,
  type Interval,
} from "@/financial/report"
import { Button } from "@/components/ui/button"
import { ReadFailure, EmptyPage, Pages, focusHeading } from "@/components/controls"
import { InputField } from "@/components/ui/field"
import { ItemGroup, Item } from "@/components/ui/item"
import { Alert } from "@/components/ui/alert"
import { dailyEquity, entryStatus, independentStatus } from "@/domain/run"
import { exitLabel, sizeLabel } from "@/domain/strategy"
import {
  usePage,
  type Browse,
  type Snapshot,
  useDirectory,
  useReport,
  useReportOffline,
} from "./state/use-report"
import { Controls } from "./ui/controls"
import { Journal } from "./ui/journal"

function Directory({
  open,
  builder,
  ...restore
}: Browse & { builder?: VisitLink; open: (id: string) => void }) {
  const paging = usePage(restore)
  const { text, filter, lookup, exactId } = paging
  const filterInput = useRef<HTMLInputElement>(null)
  const list = useDirectory(paging.cursor)
  const data = list.data
  const leaders = walletSet(data?.runs.map((run) => run.leader) ?? [])
  const matches = data?.runs.filter((r) =>
    [r.leader, r.name, r.id].some((value) => value.toLowerCase().includes(lookup))
  )
  // Filtering changes the visible rows, never the scope of the coverage warning.
  const interruptedRuns = data?.runs.filter((row) => row.gap || row.interrupted_ms !== undefined)
  const gaps = interruptedRuns?.length ?? 0
  const attention = matches?.find((row) => row.gap || row.interrupted_ms !== undefined)
  const shown = new Set(matches)
  const hiddenGaps = interruptedRuns?.filter((row) => !shown.has(row)).length

  return (
    <div className="grid gap-2 @container wrap-anywhere">
      <div className="flex flex-wrap gap-3 justify-between items-center">
        <div className="grid gap-1">
          <PageHeading title="Independent Shadow" count={matches?.length} />
          <p className="text-caption text-muted-foreground">
            Each simulation has its own cash. Open a run to inspect its decisions and frozen terms.
          </p>
        </div>
        <InputField
          ref={filterInput}
          name="run-filter"
          label="Filter this page"
          containerClass="w-full @min-[49rem]:w-72 text-caption gap-1"
          type="search"
          placeholder="Name, run ID or wallet…"
          value={text}
          onChange={(e) => filter(e.target.value)}
        />
      </div>
      {list.error && (
        <ReadFailure
          error={list.error}
          resultsId="independent-results"
          retained={!!list.data}
          pending={list.isFetching}
          retry={() => list.refetch({ cancelRefetch: false })}
        />
      )}
      <div className="flex flex-wrap gap-x-4 gap-y-1 items-center border-b">
        <h2 className="flex gap-2 items-center text-sm text-primary tracking-tight min-h-12 border-b-2 border-primary">
          <History aria-hidden className="size-4" />
          Runs
        </h2>
        <p
          id="independent-results"
          tabIndex={-1}
          role="status"
          className="text-caption text-muted-foreground empty:hidden tabular-nums"
        >
          {list.isPending
            ? "Reading simulations…"
            : data && !list.error
              ? matches?.length === 1
                ? "1 matching simulation on this page"
                : matches?.length + " matching simulations on this page"
              : "Simulations unavailable"}
        </p>
        {!!gaps && (
          <span className="inline-flex items-center gap-1.5 ms-auto text-caption font-medium text-warning">
            <TriangleAlert aria-hidden className="size-4" />
            {list.error && "Last verified · "}
            {gaps} {gaps === 1 ? "run" : "runs"} with interrupted reads or coverage gaps on this
            page
            {!!hiddenGaps && " · " + hiddenGaps + " outside filter"}
          </span>
        )}
        {attention && (
          <Button
            variant="outline"
            className="text-primary"
            onClick={() => document.getElementById("row-" + attention.id)?.focus()}
          >
            Find first issue
          </Button>
        )}
        {!!hiddenGaps && (!!matches?.length || !!list.error) && (
          <Button
            variant="ghost"
            className="text-primary"
            onClick={() => {
              filter("")
              filterInput.current?.focus()
            }}
          >
            Show all runs
          </Button>
        )}
      </div>
      {data && !list.error && !list.isFetching && !matches?.length && (
        <EmptyPage
          records={data.runs.length}
          page={paging.page}
          next={data.next_cursor}
          clear={() => {
            filter("")
            filterInput.current?.focus()
          }}
          title="No simulations yet"
        >
          Open a saved draft in Builder to review it.
          {builder && (
            <span className="flex justify-center mt-3">
              <a {...builder}>
                <FlaskConical aria-hidden />
                Open Builder
              </a>
            </span>
          )}
        </EmptyPage>
      )}
      {exactId && !list.error && !list.isPending && !matches?.some((r) => r.id === lookup) && (
        <Button
          id={"row-" + lookup}
          variant="outline"
          className="justify-self-start whitespace-normal"
          onClick={() => open(lookup)}
        >
          Open by exact run ID
        </Button>
      )}
      {!!matches?.length && (
        <Card className="overflow-clip border-x-0 border-t-0 rounded-none! shadow-none gap-0 [--columns:minmax(0,1.9fr)_minmax(0,0.95fr)_minmax(0,1.42fr)_8.5rem_1.25rem]">
          <div
            aria-hidden
            className="hidden @min-[55rem]:grid grid-cols-(--columns) gap-3 bg-muted px-4 py-2.5 text-compact font-medium text-muted-foreground border-b"
          >
            <span>Simulation and run ID</span>
            <span>Source &amp; leader</span>
            <span>Entries &amp; coverage</span>
            <span className="text-end">Started · UTC</span>
          </div>
          <ItemGroup className="gap-0 divide-y">
            {matches.map((r) => {
              const interrupted = r.interrupted_ms !== undefined
              const warning = r.gap || interrupted
              return (
                <Item key={r.id}>
                  <Button
                    variant="plain"
                    id={"row-" + r.id}
                    onClick={() => open(r.id)}
                    className="w-full min-h-row grid text-start grid-cols-[minmax(0,1fr)_auto] @min-[55rem]:grid-cols-(--columns) gap-x-3 gap-y-1 px-4 py-2 text-sm font-normal hover:bg-muted focus-visible:-outline-offset-2 whitespace-normal tabular-nums"
                  >
                    <span className="grid gap-1 min-w-0">
                      <strong className="font-semibold">{r.name}</strong>
                      <bdi className="text-xs font-mono text-muted-foreground">Run {r.id}</bdi>
                    </span>
                    <span className="grid gap-1 min-w-0 col-start-1 @min-[55rem]:col-auto">
                      <span>
                        <span className="sr-only">Source · </span>
                        {r.source === "public" ? "Public reading" : "Recorded Replay"}
                      </span>
                      <span>
                        <span className="sr-only">Leader · </span>
                        <WalletReference address={r.leader} wallets={leaders} abbreviate />
                      </span>
                    </span>
                    <span className="grid gap-1 col-start-1 @min-[55rem]:col-auto">
                      <strong className="inline-flex items-center gap-1.5 text-caption font-medium text-body">
                        {r.paused ? (
                          <PauseCircle aria-hidden />
                        ) : (
                          !warning && <CircleDashed aria-hidden />
                        )}
                        {entryStatus(r.paused, warning, "Not paused")}
                      </strong>
                      {!warning && r.source === "public" && (
                        <span className="text-compact text-muted-foreground">
                          {r.last_poll_ms === null
                            ? "No recorded poll"
                            : "Last poll · " + utc(r.last_poll_ms)}
                        </span>
                      )}
                      {warning && (
                        <span className="inline-flex items-center gap-1.5 text-caption text-warning font-medium">
                          <TriangleAlert aria-hidden className="shrink-0" />
                          {interrupted && "Read interrupted"}
                          {interrupted && r.gap && " · "}
                          {r.gap && "Coverage gap"}
                        </span>
                      )}
                    </span>
                    <span className="flex flex-wrap gap-x-1 @min-[55rem]:grid @min-[55rem]:text-end col-start-1 @min-[55rem]:col-auto text-caption text-muted-foreground">
                      <span className="@min-[55rem]:sr-only">Started</span>
                      <span className="text-foreground text-sm">
                        {utc(r.started_ms).slice(0, 10)}
                      </span>
                      <span>{utc(r.started_ms).slice(11)}</span>
                    </span>
                    <ArrowRight
                      aria-hidden
                      className="row-start-1 row-span-4 col-start-2 @min-[55rem]:row-auto @min-[55rem]:col-auto rtl:-scale-x-100 text-primary size-5"
                    />
                  </Button>
                </Item>
              )
            })}
          </ItemGroup>
        </Card>
      )}
      <Pages
        resultsId="independent-results"
        paging={paging}
        next={data?.next_cursor}
        labels={["Previous page", "Next page"]}
      />
    </div>
  )
}

function Positions({ snapshot }: { snapshot: Snapshot }) {
  const { state, settlement_scenarios: scenarios } = snapshot
  const positions = Object.entries(state.lots)
  return (
    <>
      {Object.values(state.disputes ?? {}).map((issue) => (
        <Alert key={issue.asset}>
          Payout disputed for outcome {issue.asset}. {issue.reason}. {formatDecimal(state.cash)}{" "}
          simulated USD in the ledger. Entries and disputed returns are held. Check the original
          resolution evidence.
        </Alert>
      ))}
      {positions.length > 0 && (
        <Collapsible className="text-sm border-t">
          <CollapsibleTrigger>Holdings and payout examples</CollapsibleTrigger>
          <CollapsibleContent>
            <p>
              {snapshot.valuation} Examples assume a binary payout of 1 or 0 USD per share. Net
              amounts subtract the original purchase cost including fees.
            </p>
            {positions.map(([asset, lot]) => {
              const example = scenarios[asset]
              return (
                <div key={asset} className="grid gap-1 py-3 border-b">
                  <h3>
                    Outcome {asset} · {lot.size} shares remaining
                  </h3>
                  <p>
                    Original purchase · {lot.original_size} shares for{" "}
                    {formatDecimal(lot.cost_basis_usd)} simulated USD
                  </p>
                  {state.disputes?.[asset] ? (
                    <p>Disputed. No payout estimate.</p>
                  ) : lot.resolved ? (
                    <p>Resolved. Check the journal for the recorded return.</p>
                  ) : example?.status === "illustrated" ? (
                    <>
                      <p>
                        Win · Gross {formatDecimal(example.win_gross_usd)} USD · Net{" "}
                        <bdi>{formatDecimal(example.win_net_usd)} USD</bdi>
                      </p>
                      <p>
                        Loss · Gross {formatDecimal(example.loss_gross_usd)} USD · Net{" "}
                        <bdi>{formatDecimal(example.loss_net_usd)} USD</bdi>
                      </p>
                    </>
                  ) : example?.status === "previous_sale" ? (
                    <p>Previous sale. The original payout example no longer applies.</p>
                  ) : (
                    <p>No payout example available for this holding.</p>
                  )}
                </div>
              )
            })}
          </CollapsibleContent>
        </Collapsible>
      )}
    </>
  )
}

function Detail({ id, activity }: { id: string; activity: ControlActivity }) {
  const [dates, setDates] = useState<Interval>()
  const { query: result, lastVerified } = useReport(id, dates, !!dates)
  const period = dates && lastVerified && "period" in lastVerified ? lastVerified : undefined
  // A dated export fetches its own ledger if the verified journal no longer covers its cutoff.
  const { query: all } = useReport(id, undefined, !period)
  const report = period ?? all.data
  const active = dates ? result : all
  const offline = useReportOffline() || active.isPaused
  const historical = offline || active.isFetching || !!active.error
  const now = report && ("period" in report ? report.snapshot_at_export : report)
  if (!report || !now)
    return offline ? (
      <OfflineReport />
    ) : all.error ? (
      <ReadFailure
        error={all.error}
        pending={all.isFetching}
        retry={() => all.refetch({ cancelRefetch: false })}
      />
    ) : (
      <p role="status">Reading decisions and cash…</p>
    )
  const { config, state, entry_capacity: capacity } = now
  const cash = now.spendable_usd
  const draft = config.draft
  const fixed = (config.sizing?.mode ?? "fixed") === "fixed"
  const short = fixed && capacity.cash_allowances === 0
  const latest = report.journal.at(-1)
  return (
    <div className="grid gap-4 wrap-anywhere">
      {offline && <OfflineReport />}
      {active.error && (
        <ReadFailure
          error={active.error}
          retained
          pending={active.isFetching}
          retry={() => active.refetch({ cancelRefetch: false })}
        />
      )}
      {dates && !result.data && (
        <p role="status">
          {result.isFetching ? "Reading period…" : "Period unavailable."}{" "}
          {"period" in report
            ? "Showing the last verified period below."
            : "Showing lifetime evidence."}
        </p>
      )}
      <div className="grid grid-cols-[minmax(0,1fr)_auto] @max-[27rem]:grid-cols-1 @max-[27rem]:justify-items-start items-center gap-x-3 gap-y-1">
        <p className="col-span-full text-sm text-muted-foreground">
          Independent Shadow · Simulation only ·{" "}
          {config.source === "public" ? "Public trades" : "Recorded trades"}
        </p>
        <h1
          className="text-page-heading"
          id={"independent-" + id}
          tabIndex={-1}
          ref={focusHeading}
          aria-describedby={"run-id-" + report.run}
        >
          {draft?.name ?? "Replay"}{" "}
          {draft && (
            <span className="text-muted-foreground text-lg tracking-normal font-medium">
              · Frozen revision {draft.revision}
            </span>
          )}
        </h1>
        <Button variant="outline" disabled={active.isFetching} onClick={() => active.refetch()}>
          <RefreshCw aria-hidden />
          Refresh
        </Button>
        <p id={"run-id-" + report.run} className="col-span-full text-caption text-muted-foreground">
          Run <bdi className="select-all font-mono">{report.run}</bdi>
        </p>
      </div>
      <Card
        as="section"
        className="grid border-x-0 rounded-none shadow-none grid-cols-[minmax(0,1fr)_minmax(0,1.2fr)_minmax(0,1fr)] @max-[49rem]:grid-cols-1 @min-[49rem]:divide-x @max-[49rem]:divide-y [&>div]:p-4 @max-[36rem]:[&>div]:p-3 [&>div]:content-center"
      >
        <div>
          <p className="text-sm font-medium text-muted-foreground">
            {historical
              ? "Last verified available cash"
              : "period" in report
                ? "Available at export"
                : "Available now"}{" "}
            · Simulated USD
          </p>
          <p className="text-3xl @max-[24rem]:text-xl font-semibold tracking-tight tabular-nums mt-1">
            <MetricValue value={cash} kind="amount" />
          </p>
          <p className="text-caption text-muted-foreground mt-1">
            {formatDecimal(state.reserved)} reserved · {formatDecimal(now.pending_settlement_usd)}{" "}
            awaiting settlement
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
                  : fixed
                    ? "Cash available for entries"
                    : sizeLabel(config.sizing)}
          </h2>
          <p>
            {fixed ? (
              <>
                Each buy needs {formatDecimal(config.entry)} simulated USD.
                {short ? " A smaller buy is not allowed." : " Other rules still apply."}
              </>
            ) : (
              <>
                Up to {formatDecimal(config.entry)} simulated USD per buy. The next eligible quote
                determines the cost.
              </>
            )}
          </p>
        </div>
        <div className="text-sm bg-surface">
          <p className="flex gap-2 items-center font-semibold">
            <Radio className="size-4 shrink-0" aria-hidden />
            {config.source === "replay"
              ? "Recorded replay"
              : state.supervised
                ? "Monitoring requested"
                : "Monitoring off"}
          </p>
          <p className="mt-1 text-muted-foreground">
            {independentStatus(now)} ·{" "}
            {state.last_poll_ms ? "Last poll " + utc(state.last_poll_ms) : "No poll on record"}
          </p>
          {config.source === "public" && state.supervised && !("period" in report) && (
            <p className="mt-1">
              {!state.last_poll_ms
                ? "No observation verified yet. Check the reader in Operations if the first poll is overdue."
                : state.gap || state.interrupted_ms !== undefined
                  ? "Coverage is incomplete. Check the journal and the reader before resuming."
                  : "This is the last completed read. Check the reader in Operations if the time stops advancing."}
            </p>
          )}
        </div>
      </Card>
      <div className="flex items-center flex-wrap gap-x-4 gap-y-1 text-sm border-b pb-2">
        <div className="grid gap-1 me-auto">
          <strong>
            {latest
              ? ("period" in report ? "Last period record" : "Last journal record") +
                " · " +
                utc(latest.occurred_ms)
              : "No recorded decisions in this view"}
          </strong>
          <p className="text-muted-foreground">{now.valuation}</p>
        </div>
        {latest && (
          <Button variant="outline" onClick={() => document.getElementById("run-journal")?.focus()}>
            <History aria-hidden />
            Inspect journal
          </Button>
        )}
        <Button
          variant="ghost"
          className="text-primary"
          onClick={() => document.getElementById("frozen-run")?.focus()}
        >
          Check terms
        </Button>
      </div>
      {!("period" in report) && (
        <Controls
          activity={activity}
          run={report}
          blocked={historical || !!all.error || all.isFetching || all.isPaused}
        />
      )}
      {state.interrupted_ms !== undefined && (
        <ReadInterruption since={state.interrupted_ms} monitoring={state.supervised} />
      )}
      {state.gap && <Alert>Observation gap. Check the journal before relying on coverage.</Alert>}
      {"period" in report && (
        <p className="font-medium">
          Journal · {report.period.first_utc} through {report.period.last_utc} UTC · Balances above
          are at export
        </p>
      )}
      <Journal
        key={"period" in report ? report.period.first_utc + report.period.last_utc : "lifetime"}
        report={report}
      />
      <Positions snapshot={now} />
      <Collapsible className="border-t text-sm">
        <CollapsibleTrigger id="frozen-run">Frozen terms & coverage</CollapsibleTrigger>
        <CollapsibleContent>
          <p>
            {exitLabel(config)} · Starting budget {formatDecimal(config.budget)} simulated USD ·
            Fees paid <MetricValue kind="amount" value={state.fees} /> USD
          </p>
          <p>
            {capacity.cash_allowances} full allowances fit in available cash. This count assumes
            each buy uses the entire cap.
          </p>
          <p>
            {config.fee_model} · {config.settlement_model}
          </p>
          <WalletAddress address={config.leader} />
          {draft && (
            <p>
              Draft {draft.id} · revision {draft.revision}
            </p>
          )}
          <p>
            Simulation started {utc(config.start_ms)} · Original engine {config.engine_version}
          </p>
          <p>
            {config.matching
              ? "Check Operations for current availability. Matching rechecks this run’s terms."
              : "Matching held. Inspect the original journal before starting a new run."}
          </p>
          <p>Lifetime coverage at export</p>
          <Coverage value={now.observation_coverage} />
        </CollapsibleContent>
      </Collapsible>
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
      <PeriodForm select={setDates} reset={dates ? () => setDates(undefined) : undefined}>
        {"period" in report && (
          <>
            <p>
              From {report.period.first_utc} through {report.period.last_utc} UTC · Opening cash{" "}
              {report.period.opening?.cash_usd == null
                ? "unknown"
                : formatDecimal(report.period.opening?.cash_usd)}{" "}
              · Closing cash{" "}
              {report.period.closing?.cash_usd == null
                ? "unknown"
                : formatDecimal(report.period.closing?.cash_usd)}{" "}
              simulated USD
            </p>
            {report.period.evidence_issue ? (
              <Alert>Balances unavailable. {report.period.evidence_issue.message}</Alert>
            ) : (
              <p>
                Cash change {formatDecimal(report.period.cash_change_usd)} · Fees{" "}
                {formatDecimal(report.period.modeled_fees_usd)} simulated USD
              </p>
            )}
            <p>
              Through record {report.period.journal_through_seq ?? "unknown"} · Exported{" "}
              {utc(report.period.exported_at_utc)}
            </p>
            <Collapsible>
              <CollapsibleTrigger>Daily equity · UTC midnight</CollapsibleTrigger>
              <CollapsibleContent className="grid gap-2 text-sm tabular-nums">
                <p>
                  Simulated USD at each change. Each row applies until the next listed midnight.
                  Daily changes need two verified boundaries and exclude new allocations.
                </p>
                {!report.period.evidence_issue &&
                  dailyEquity(report.period.equity.boundaries).map((point) => (
                    <p key={point.at_ms}>
                      {utc(point.at_ms).slice(0, 10)} ·{" "}
                      {point.equity_usd === null
                        ? "Unknown · " + point.status
                        : formatDecimal(point.equity_usd) + " simulated USD · Verified flat"}
                      {point.change === null
                        ? " · Daily change unavailable"
                        : " · Prior day " + point.change + " simulated USD"}
                    </p>
                  ))}
                <p>
                  Trader capital and comparable fills are unavailable. No performance comparison.
                </p>
              </CollapsibleContent>
            </Collapsible>
            <p>{report.period.basis}</p>
            <Coverage value={report.period.observation_coverage} />
          </>
        )}
      </PeriodForm>
    </div>
  )
}
export default function Independent({
  builder,
  active,
  visit,
  id,
  open,
  back,
  origin,
  directory,
  remember,
}: Browse & {
  builder?: VisitLink
  active: boolean
  visit: string
  id?: string
  open: (id: string) => void
  back: () => void
  origin?: string
}) {
  const activity = useControlActivity()
  return (
    <>
      <ControlNotices activity={activity} visible={id} mode="Independent" open={open} />
      {active &&
        (!id ? (
          <Directory
            key={visit}
            builder={builder}
            open={open}
            directory={directory}
            remember={remember}
          />
        ) : (
          <div>
            <Button variant="ghost" className="mb-3" onClick={back}>
              <ArrowLeft className="rtl:-scale-x-100" aria-hidden />
              Back to {origin ?? "simulations"}
            </Button>
            <Detail key={visit} id={id} activity={activity} />
          </div>
        ))}
    </>
  )
}
