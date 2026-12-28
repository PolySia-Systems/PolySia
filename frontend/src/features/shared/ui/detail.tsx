import { Collapsible, CollapsibleTrigger, CollapsibleContent } from "@/components/ui/collapsible"
import { cashChange, entryStatus } from "@/domain/run"
import { decisionLabel, memberLabel, pairName, allocationNote } from "../model/decision"
import { WalletAddress } from "@/financial/identity"
import { MetricValue } from "@/financial/values"
import { formatDecimal } from "@/financial/decimal"
import { utc } from "@/platform/format/time"
import { Card } from "@/components/ui/card"
import { Exposure } from "./exposure"
import { useState } from "react"
import { Button } from "@/components/ui/button"
import { Alert } from "@/components/ui/alert"
import { ReadingSection, ReadFailure, focusHeading, useReviewFocus } from "@/components/controls"
import {
  reportCount,
  ReadInterruption,
  JournalUpdates,
  useJournalWindow,
  ExactEvidence,
  ExportReport,
  PeriodForm,
  type Interval,
} from "@/financial/report"
import { exitLabel } from "@/domain/strategy"
import { useCommands, usePeriod, type Steps, type Account } from "../state/use-accounts"

const descriptions = {
  pause: ["Pause member", "Pause new entries for this member. Existing shares remain."],
  resume: [
    "Resume member",
    "Allow new entries for this member after the new cutoff. Monitoring is separate.",
  ],
  release: [
    "Release restore hold",
    "Remove the inspected restore hold. Monitoring and member pauses need separate actions.",
  ],
  supervise: [
    "Start monitoring",
    "Monitor public activity for both members. Both entries will be paused. Any unsent buy will be canceled. Resume entries separately.",
  ],
  unsupervise: [
    "Stop monitoring",
    "Stop automatic public reading for both members, pause both and cancel an unsent buy. Pending sales and existing obligations remain.",
  ],
}
function ReportPeriod({ run }: { run: Account }) {
  const [dates, select] = useState<Interval>()
  const { query, data } = usePeriod(run, dates)
  const p = data?.period
  return (
    <section className="grid gap-3 border-t pt-5">
      <PeriodForm select={select} />
      {query.isFetching && <p role="status">Reading UTC period…</p>}
      {query.error && <ReadFailure error={query.error} retry={() => query.refetch()} />}
      {data && (query.error || query.isPaused || !query.data) && (
        <p>Showing the last verified period below.</p>
      )}
      {data && p && (
        <>
          <h3>
            {p.from} through {p.through} · {p.time_basis}
          </h3>
          <p>
            As of {utc(p.as_of_ms)} · {p.status}
          </p>
          <p>
            Through record {p.journal_through_seq} · Exported {utc(p.exported_ms)}
          </p>
          {p.status === "reconciled" ? (
            <>
              <p>
                Opening {formatDecimal(p.opening.cash_usd)} · Closing{" "}
                {formatDecimal(p.closing.cash_usd)} · Fees {formatDecimal(p.activity.fees_usd)}{" "}
                simulated USD
              </p>
              <p>{p.decisions.length} recorded decisions in this period</p>
            </>
          ) : (
            <Alert>Period balances unavailable. Do not infer zero activity.</Alert>
          )}
          <p>{p.limitations.join(" ")}</p>
          <ExactEvidence value={data} title="Period decisions and balances" />
          <ExportReport value={data} label="shared-period" />
        </>
      )}
    </section>
  )
}

export function Detail({
  run,
  steps,
  blocked,
  refresh,
}: {
  run: Account
  steps: Steps
  blocked: boolean
  refresh: () => void
}) {
  const controls = useCommands(run, steps, blocked)
  const { review, slots } = controls
  const focus = useReviewFocus(
    controls.open,
    controls.close,
    "shared-" + run.shared_account_id,
    blocked || (!!review && review.version !== run.version)
  )
  const { config, state, shared_account_id: id } = run
  const forward = "supervised" in state
  const paused = state.restore_hold
  function memberStatus(key: string) {
    const member = state.members[key]
    return entryStatus(
      member.paused,
      paused ||
        ("gap" in member && !!member.gap) ||
        ("interrupted_ms" in member && member.interrupted_ms !== undefined)
    )
  }
  const disabled = blocked || controls.busy || !!review || !!controls.pending
  const view = useJournalWindow(state.journal, (_, index) => index + 1)
  const { rows, end, inspect, earlier } = view
  const { lookup } = controls
  const label = (key: string) => memberLabel(key, config.members)
  const lastMatch = state.journal.findLast((row) => row.financial_effect === "match")
  const selected = review?.member ? config.members[review.member] : undefined
  return (
    <div className="grid gap-4 text-sm wrap-anywhere">
      <div className="grid gap-1">
        <div className="flex items-center justify-between gap-2 flex-wrap">
          <div>
            <p className="text-primary mb-1">
              Shadow · One shared pool ·{" "}
              {forward
                ? "Public trades"
                : "recorded" in run.request
                  ? "Independent recording"
                  : "Supplied trades"}
            </p>
            <h1 className="text-page-heading" id={"shared-" + id} ref={focusHeading} tabIndex={-1}>
              {forward ? "Shared Forward" : "Recorded Replay"}{" "}
              <span className="block text-base font-medium tracking-normal">
                {pairName(config.members)}
              </span>
            </h1>
          </div>
          <Button variant="outline" disabled={controls.busy} onClick={refresh}>
            Refresh
          </Button>
        </div>
        <p className="text-caption text-muted-foreground">
          Account <bdi className="select-all font-mono">{id}</bdi>
        </p>
      </div>
      <Card
        as="section"
        className="grid border-x-0 rounded-none shadow-none @min-[49rem]:grid-cols-[minmax(0,1fr)_minmax(0,1.6fr)] @min-[49rem]:divide-x @max-[49rem]:divide-y [&>div]:p-4 @max-[36rem]:[&>div]:p-3 [&>div]:content-center"
      >
        <div>
          <p
            className="text-sm font-medium text-muted-foreground"
            tabIndex={-1}
            id="shared-balance"
          >
            {blocked ? "Last verified available cash" : "Available"} · simulated USD
          </p>
          <p className="text-3xl mt-1 @max-[24rem]:text-xl font-semibold tracking-tight tabular-nums">
            <MetricValue kind="amount" value={run.shared_spendable_usd} />
          </p>
          <p className="text-caption text-muted-foreground mt-1">
            {formatDecimal(run.reserved_usd)} reserved ·{" "}
            <MetricValue kind="amount" value={state.fees_usd} /> fees
          </p>
        </div>
        <div className="grid gap-1 bg-surface">
          <h2 className="text-base">
            {paused
              ? "Restore hold"
              : forward
                ? state.supervised
                  ? "Monitoring requested"
                  : "Monitoring off"
                : controls.pending
                  ? "Check interrupted step"
                  : run.finished
                    ? "Replay finished"
                    : state.pending
                      ? "Match pending"
                      : "Ready for one step"}
          </h2>
          <p>
            {forward
              ? state.last_poll_ms
                ? "Last poll · " + utc(state.last_poll_ms)
                : "No poll on record"
              : "Simulated time · " + utc(state.clock_ms)}
          </p>
          {forward && (
            <p>
              {Object.values(state.members).every((member) => member.paused)
                ? "Both entries paused"
                : Object.keys(state.members)
                    .map((key) => label(key) + " · " + memberStatus(key))
                    .join(" · ")}
            </p>
          )}
          <p className="empty:hidden">
            {allocationNote(config.members, run.request.starting_cash_usd)}
          </p>
          {"asset_cap_usd" in run.request && (
            <p>Per outcome · {formatDecimal(run.request.asset_cap_usd)} simulated USD</p>
          )}
          {forward && (
            <div className="mt-1">
              <Button
                variant="outline"
                disabled={disabled || paused}
                onClick={(e) =>
                  focus.review(e.currentTarget, state.supervised ? "unsupervise" : "supervise")
                }
              >
                {descriptions[state.supervised ? "unsupervise" : "supervise"][0]}
              </Button>
            </div>
          )}
        </div>
      </Card>
      <div className="flex items-center flex-wrap gap-2 border-b pb-2">
        <h2 className="text-sm me-auto">Inspect a strategy</h2>
        {Object.keys(config.members).map((key) => (
          <Button
            key={key}
            variant="outline"
            onClick={() => document.getElementById("shared-member-" + key)?.focus()}
          >
            <span className="sr-only">Inspect</span>
            {config.members[key].name} · {label(key)}
          </Button>
        ))}
        {!forward && (
          <Button
            variant="ghost"
            className={controls.pending ? "text-warning" : "text-primary"}
            onClick={() => document.getElementById("replay-progress")?.focus()}
          >
            {controls.pending ? "Review interrupted step" : "Replay progress"}
          </Button>
        )}
      </div>
      {lastMatch?.financial_effect === "match" && (
        <section className="border-s-2 border-primary ps-4 grid gap-1">
          <p>
            Last trade check · {config.members[lastMatch.member].name} · {label(lastMatch.member)} ·{" "}
            {utc(lastMatch.booked_ms)}
          </p>
          <h2 className="text-operation">{decisionLabel(lastMatch)}</h2>
          <p>
            Cash change {cashChange(lastMatch.order.side, lastMatch)} simulated USD ·{" "}
            {formatDecimal(lastMatch.fee_usd)} USD fee included ·{" "}
            {state.members[lastMatch.member].lots[lastMatch.order.asset]?.shares ?? "Unknown"}{" "}
            shares held now
          </p>
        </section>
      )}
      <Exposure risk={run.exposure} members={config.members} pending={state.pending} />
      {state.pending && (
        <div>
          <strong>
            Pending {state.pending.order.side} · {label(state.pending.member)}
          </strong>
          <ExactEvidence value={state.pending} title="Pending order and reservation" />
        </div>
      )}
      {"disputes" in state && state.disputes && Object.keys(state.disputes).length > 0 && (
        <Alert>
          Settlement disputed. Restricted funds are unavailable.
          <ExactEvidence value={state.disputes} />
        </Alert>
      )}
      {paused && (
        <Alert>
          Inspect all commitments and controls before releasing this restore hold.
          <Button
            variant="outline"
            disabled={disabled}
            onClick={(e) => focus.review(e.currentTarget, "release")}
          >
            Release restore hold
          </Button>
        </Alert>
      )}
      {forward ? (
        <div className="grid gap-2">
          <p>Check Operations for worker progress. Both members draw from the same cash.</p>
          {"observation_coverage" in run && (
            <div className="grid gap-1">
              <p>
                {reportCount(run.state.poll_count, "completed poll")} ·{" "}
                {reportCount(run.observation_coverage.partial_receipts, "partial receipt")} ·{" "}
                {reportCount(run.state.omitted, "omitted observation")}
              </p>
              {!!run.observation_coverage.earlier_unknown && (
                <p>
                  Earlier coverage unknown for{" "}
                  {reportCount(run.observation_coverage.earlier_unknown, "poll")}.
                </p>
              )}
              {Object.entries(run.observation_coverage.wallets).map(
                ([leader, issue]) =>
                  issue && (
                    <p key={leader}>
                      Wallet <bdi>{leader}</bdi> ·{" "}
                      {reportCount(issue.affected_receipts, "affected read")} · {issue.last_reason}{" "}
                      · {utc(issue.last_ms)}
                    </p>
                  )
              )}
              <ExactEvidence
                title="Reader coverage and omissions"
                value={run.observation_coverage}
              />
            </div>
          )}
        </div>
      ) : (
        <div className="grid gap-2">
          <h2 id="replay-progress" tabIndex={-1} className="text-base">
            Replay progress
          </h2>
          <p>
            {run.finished
              ? "No further observations to process."
              : state.pending
                ? "The next step checks the reserved order for a match."
                : "One step checks the next scheduled decision. A reservation requires a later match."}
          </p>
          <p>
            After an interruption, compare the account and step ID with the journal before
            advancing. Each new step is a separate decision.
          </p>
          {controls.pending ? (
            <>
              <p>Step {controls.pending.step_id}</p>
              <Button disabled={controls.busy} onClick={() => controls.step.run("check")}>
                Check same step
              </Button>
              {controls.acknowledge && (
                <Alert>
                  This Replay changed. The step is absent from the current journal and its old
                  version cannot advance this account. Its original outcome is unknown. Review the
                  current decisions before continuing.
                  <Button
                    disabled={blocked || controls.busy}
                    variant="outline"
                    onClick={controls.acknowledge}
                  >
                    Use current Replay
                  </Button>
                </Alert>
              )}
              {controls.pending.retryable && controls.pending.version === run.version && (
                <Button
                  disabled={
                    controls.busy ||
                    blocked ||
                    paused ||
                    run.finished ||
                    run.version !== controls.pending.version
                  }
                  onClick={() => controls.step.run("retry")}
                >
                  Retry identical step
                </Button>
              )}
            </>
          ) : (
            <Button
              disabled={disabled || run.finished || paused}
              onClick={() => controls.step.run(undefined)}
            >
              Advance one step
            </Button>
          )}
        </div>
      )}
      {controls.current && (
        <p role="status">
          {controls.current.request} · {utc(controls.current.at)} ·{" "}
          {controls.current.result ?? "Checking the result…"}
        </p>
      )}
      {controls.message && <p role="status">{controls.message}</p>}
      {(controls.commit.error || controls.step.error) && (
        <Alert>{(controls.commit.error ?? controls.step.error)?.message}</Alert>
      )}
      <div className="grid grid-cols-2 gap-x-6 @max-[42rem]:grid-cols-1">
        {Object.entries(config.members).map(([key, m]) => {
          const member = state.members[key]
          return (
            <Card
              as="section"
              className="py-4 border-x-0 rounded-none shadow-none grid gap-2 min-w-0 content-start"
              key={key}
            >
              <h2 id={"shared-member-" + key} tabIndex={-1}>
                {m.name} · <span className="text-primary">{label(key)}</span>
              </h2>
              <p>
                Frozen revision {m.revision} ·{" "}
                <bdi className="select-all font-mono text-xs text-balance">{key}</bdi>
              </p>
              <WalletAddress address={m.leader} />
              <p>
                {exitLabel(m)} · Max {formatDecimal(m.entry_usd)}&nbsp;USD per buy ·{" "}
                {formatDecimal(m.budget_usd)}&nbsp;USD budget
                {m.allocation_usd && (
                  <>
                    {" "}
                    · {m.weight}% of shared cash · {formatDecimal(m.allocation_usd)} USD allocated
                  </>
                )}
              </p>
              <strong>
                {formatDecimal(member.available_usd)}&nbsp;USD member allowance ·{" "}
                {memberStatus(key)}
              </strong>
              {"interrupted_ms" in member && member.interrupted_ms !== undefined && (
                <ReadInterruption
                  since={member.interrupted_ms}
                  monitoring={forward && state.supervised}
                />
              )}
              {"gap" in member && member.gap && <Alert>Coverage gap. Inspect the journal.</Alert>}
              {Object.entries(member.lots).map(([asset, lot]) => (
                <div key={asset} className="border-t py-2">
                  <p>
                    Outcome {asset} · {lot.shares}&nbsp;shares · Cost basis{" "}
                    {formatDecimal(lot.cost_basis_usd)}&nbsp;USD
                  </p>
                  {lot.protection && formatDecimal(lot.shares) !== "0" && (
                    <Alert>
                      {lot.protection.reason} triggered at {lot.protection.bid} USD · {lot.shares}{" "}
                      of {lot.protection.shares} shares remain. The {lot.protection.floor} USD floor
                      still applies.
                      {state.pending?.member === key && state.pending.order.asset === asset
                        ? " An order is awaiting its result."
                        : " A reduction needs a fresh eligible bid."}
                    </Alert>
                  )}
                  <ExactEvidence value={lot} title="Payout and settlement evidence" />
                </div>
              ))}
              {member.paused && run.resume_blocker && (
                <p id={"resume-" + key}>{run.resume_blocker}</p>
              )}
              <Button
                variant="outline"
                aria-label={(member.paused ? "Resume " : "Pause ") + label(key).toLowerCase()}
                aria-describedby={member.paused && run.resume_blocker ? "resume-" + key : undefined}
                disabled={disabled || paused || (member.paused && !!run.resume_blocker)}
                onClick={(e) =>
                  focus.review(e.currentTarget, member.paused ? "resume" : "pause", key)
                }
              >
                {member.paused ? "Resume member" : "Pause member"}
              </Button>
              <Button
                variant="ghost"
                className="text-primary"
                onClick={() => document.getElementById("shared-balance")?.focus()}
              >
                Back to shared balance
              </Button>
            </Card>
          )
        })}
      </div>
      {review && (
        <Card as="section" className="grid gap-2 p-4" onKeyDown={focus.onKeyDown}>
          <h2 tabIndex={-1} ref={focusHeading}>
            {descriptions[review.action][0]} · Shadow {forward ? "Forward" : "Replay"}
          </h2>
          <p>{pairName(config.members)}</p>
          <p>Account {id}</p>
          {selected && (
            <p>
              {selected.name} · {review.member && label(review.member)} · revision{" "}
              {selected.revision} · <bdi className="select-all">{review.member}</bdi>
            </p>
          )}
          <p>
            {descriptions[review.action][1]}
            {review.action === "pause" && (
              <>
                {state.pending &&
                state.pending.member === review.member &&
                state.pending.order.side === "BUY"
                  ? " Cancel this member’s unsent buy."
                  : " No unsent buy to cancel for this member."}
                {forward
                  ? state.supervised
                    ? " Monitoring continues."
                    : " Monitoring remains off."
                  : run.finished
                    ? " Replay finished. No more steps."
                    : " Replay advances manually."}
              </>
            )}
          </p>
          {review.action === "supervise" && "reader_slots" in config && (
            <p>
              {config.reader_slots} {config.reader_slots === 1 ? "reader" : "readers"} needed.{" "}
              {!blocked && slots.data && !slots.error && !slots.isPaused
                ? slots.data.occupied + " of " + slots.data.limit + " in use."
                : "Occupancy unknown."}{" "}
              Server admission decides.
            </p>
          )}
          {blocked && (
            <Alert>
              Current account unverified. Confirmation is disabled until a fresh read succeeds.
            </Alert>
          )}
          {review.version !== run.version && (
            <Alert>Controls changed. Check the latest state before continuing.</Alert>
          )}
          <div ref={focus.actions} className="flex flex-wrap gap-2 scroll-my-3">
            <Button
              focusableWhenDisabled
              disabled={
                blocked ||
                review.version !== run.version ||
                controls.busy ||
                (review.action === "resume" && !!run.resume_blocker)
              }
              onClick={() => controls.commit.run(review)}
            >
              Confirm change
            </Button>
            <Button variant="ghost" onClick={focus.cancel}>
              Cancel
            </Button>
          </div>
        </Card>
      )}
      <ReadingSection>
        <h2>Decisions · newest first</h2>
        <JournalUpdates
          view={view}
          automatic={forward && state.supervised}
          through={rows[0]?.booked_ms}
        />
        {!state.journal.length && (
          <p>No decisions recorded. This does not prove complete coverage.</p>
        )}
        {rows.map((row, index) => {
          const source = lookup(row)
          return (
            <Collapsible
              key={end - index}
              className="py-2 border-b"
              onFocusCapture={inspect}
              onPointerDownCapture={inspect}
              onClickCapture={inspect}
            >
              <CollapsibleTrigger>
                #{end - index} · {decisionLabel(row)} · {row.member && label(row.member) + " · "}
                {utc(row.booked_ms)}
              </CollapsibleTrigger>
              <CollapsibleContent>
                {"member" in row && row.member && <p>Member {row.member}</p>}
                {"step_id" in row && row.step_id && <p>Recorded step {row.step_id}</p>}
                {row.financial_effect === "match" && (
                  <p>
                    Cash change {cashChange(row.order.side, row)} simulated USD · Gross{" "}
                    {formatDecimal(row.gross_usd)} · Fee {formatDecimal(row.fee_usd)} · Cash after
                    trade check {formatDecimal(row.cash_after_usd)}&nbsp;USD
                  </p>
                )}
                {row.financial_effect === "reserve" && (
                  <p>
                    Reserved {formatDecimal(row.reserve_usd)} simulated USD at approval. A match is
                    a separate posting.
                  </p>
                )}
                {source && (
                  <p>
                    Observation {source.id} · Asset {source.asset} · Wallet{" "}
                    <bdi>{source.leader}</bdi>
                  </p>
                )}
                {!source && <p>Original observation not linked in this view.</p>}
                <ExactEvidence value={{ row, source }} />
              </CollapsibleContent>
            </Collapsible>
          )
        })}
        {earlier && (
          <Button variant="ghost" onClick={earlier}>
            Earlier decisions
          </Button>
        )}
      </ReadingSection>
      <p>
        {config.valuation} · {config.fee_model} · {config.settlement_model}
      </p>
      <ExactEvidence
        title="Frozen terms and control history"
        value={{ config, controls: state.controls }}
      />
      <ExportReport value={run} label="shared-lifetime" />
      <ReportPeriod run={run} />
    </div>
  )
}
