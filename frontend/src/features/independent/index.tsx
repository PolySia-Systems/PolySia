import { Collapsible, CollapsibleTrigger, CollapsibleContent } from "@/components/ui/collapsible"
import { WalletAddress } from "@/financial/identity"
import { MetricValue } from "@/financial/values"
import { formatDecimal } from "@/financial/decimal"
import { utc } from "@/platform/format/time"
import { Card } from "@/components/ui/card"
import { useControlActivity, type ControlActivity } from "./state/use-controls"
import { ControlNotices } from "@/workspace/control-notices"
import { useState } from "react"
import { ArrowLeft, ArrowRight, RefreshCw, Radio } from "lucide-react"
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
import { ReadFailure, Pages, focusHeading } from "@/components/controls"
import { Input } from "@/components/ui/input"
import { Alert } from "@/components/ui/alert"
import { dailyEquity } from "@/domain/run"
import { policies } from "@/domain/strategy"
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

function Directory({ open, ...restore }: Browse & { open: (id: string) => void }) {
  const paging = usePage(restore)
  const { text, filter, lookup, exactId } = paging
  const list = useDirectory(paging.cursor)
  const data = list.data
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
      {list.error && (
        <ReadFailure error={list.error} retained={!!list.data} retry={() => list.refetch()} />
      )}
      <p
        id="independent-results"
        tabIndex={-1}
        role="status"
        className="text-sm text-muted-foreground empty:hidden"
      >
        {list.isPending
          ? "Reading simulations…"
          : data && !list.error
            ? matches?.length + " matching simulations on this page"
            : null}
      </p>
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
          <Button
            variant="record"
            key={r.id}
            id={"row-" + r.id}
            onClick={() => open(r.id)}
            className="flex items-center justify-between gap-3 p-5"
          >
            <span className="grid gap-1">
              <strong>
                {r.name} · {r.source === "public" ? "Public reading" : "Recorded"}
              </strong>
              <span className="text-sm">
                {r.paused
                  ? "Entries paused"
                  : r.gap || r.interrupted_ms !== undefined
                    ? "Entries held"
                    : "Entries enabled"}
                {r.interrupted_ms !== undefined && " · Read interrupted"}{" "}
                {r.gap ? " · Coverage gap" : ""} · Started {utc(r.started_ms)}
              </span>
              <bdi className="text-caption text-muted-foreground">Run {r.id}</bdi>
            </span>
            <ArrowRight aria-hidden className="rtl:-scale-x-100 shrink-0 size-5" />
          </Button>
        ))}
      </div>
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
  const { query: all } = useReport(id)
  const { query: result, lastVerified } = useReport(id, dates, !!dates)
  const report = dates && lastVerified && "period" in lastVerified ? lastVerified : all.data
  const active = dates ? result : all
  const offline = useReportOffline() || active.isPaused
  const historical = offline || active.isFetching || !!active.error
  const now = report && ("period" in report ? report.snapshot_at_export : report)
  if (!report || !now)
    return offline ? (
      <OfflineReport />
    ) : all.error ? (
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
      {offline && <OfflineReport />}
      {active.error && <ReadFailure error={active.error} retained retry={() => active.refetch()} />}
      {dates && !result.data && (
        <p role="status">
          {result.isFetching ? "Reading period…" : "Period unavailable."}{" "}
          {"period" in report
            ? "Showing the last verified period below."
            : "Showing lifetime evidence."}
        </p>
      )}
      <div className="flex items-start justify-between gap-3 flex-wrap">
        <div>
          <p className="text-sm text-muted-foreground mb-1">Independent Shadow · Simulation only</p>
          <h1 id={"independent-" + id} tabIndex={-1} ref={focusHeading}>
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
      <Card
        as="section"
        className="p-6 @max-[36rem]:p-4 grid grid-cols-[1fr_1.2fr_1fr] @max-[49rem]:grid-cols-1 gap-5 @max-[36rem]:gap-3 items-center"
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
          <p className="text-4xl font-semibold tracking-tight tabular-nums mt-1">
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
                  : "Cash available for entries"}
          </h2>
          <p>
            Each buy needs {formatDecimal(config.entry)} simulated USD.
            {short ? " A smaller buy is not allowed." : " Other rules still apply."}
          </p>
        </div>
        <div className="text-sm border-s ps-5 @max-[49rem]:border-s-0 @max-[49rem]:ps-0">
          <p className="flex gap-2 items-center font-semibold">
            <Radio className="size-4 shrink-0" aria-hidden />
            {config.source === "replay"
              ? "Recorded replay"
              : state.supervised
                ? "Monitoring requested"
                : "Monitoring off"}
          </p>
          <p className="mt-1 text-muted-foreground">
            {state.paused
              ? "Entries paused"
              : state.interrupted_ms || state.gap
                ? "Entries held"
                : "Entries enabled"}{" "}
            · {state.last_poll_ms ? "Last poll " + utc(state.last_poll_ms) : "No poll on record"}
          </p>
        </div>
      </Card>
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
        <CollapsibleTrigger>Frozen terms & coverage</CollapsibleTrigger>
        <CollapsibleContent>
          <p>
            {policies[config.policy]} · Starting budget {formatDecimal(config.budget)} simulated USD
            · Fees paid <MetricValue kind="amount" value={state.fees} /> USD
          </p>
          <p>
            {config.fee_model} · {config.settlement_model}
          </p>
          <p>{now.valuation}</p>
          <WalletAddress address={config.leader} />
          <p>Run {report.run}</p>
          {draft && (
            <p>
              Draft {draft.id} · revision {draft.revision}
            </p>
          )}
          <p>
            Simulation started {utc(config.start_ms)} · Engine {config.engine_version}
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
  active,
  visit,
  id,
  open,
  back,
  origin,
  directory,
  remember,
}: Browse & {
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
          <Directory key={visit} open={open} directory={directory} remember={remember} />
        ) : (
          <div className="max-w-6xl mx-auto">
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
