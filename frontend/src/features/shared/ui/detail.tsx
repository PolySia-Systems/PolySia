import { Exposure } from "./exposure"
import { useState } from "react"
import { Button } from "@/components/ui/button"
import { Alert } from "@/components/ui/alert"
import { ReadFailure } from "@/components/controls"
import { ExactEvidence, ExportReport, PeriodForm, type Interval } from "@/financial/report"
import { policies } from "@/domain/strategy"
import { useCommands, usePeriod, type Steps, type Account } from "../state/use-accounts"

const descriptions = {
  pause: [
    "Pause member",
    "Pause this member’s entries and cancel their unsent buy. Monitoring and existing exposure remain.",
  ],
  resume: [
    "Resume member",
    "Allow new entries for this member after the new cutoff. Monitoring is separate.",
  ],
  release: [
    "Release restore hold",
    "Remove the inspected restore hold. Monitoring and member pauses need separate actions.",
  ],
  supervise: [
    "Start supervised reading",
    "Request readers for this account. Both members will be paused. Any unsent buy will be cancelled.",
  ],
  unsupervise: [
    "Stop supervised reading",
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
            As of {new Date(p.as_of_ms).toISOString()} · {p.status}
          </p>
          <p>
            Through record {p.journal_through_seq} · Exported{" "}
            {new Date(p.exported_ms).toISOString()}
          </p>
          {p.status === "reconciled" ? (
            <>
              <p>
                Opening {p.opening.cash_usd} · Closing {p.closing.cash_usd} · Fees{" "}
                {p.activity.fees_usd} simulated USD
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
  const { config, state, shared_account_id: id } = run
  const forward = "supervised" in state
  const paused = state.restore_hold
  const disabled = blocked || controls.busy || !!review || !!controls.pending
  const [limit, more] = useState(12)
  const [pinned, pin] = useState<number>()
  const total = state.journal.length
  const end = Math.min(pinned ?? total, total)
  const { lookup } = controls
  const selected = review?.member ? config.members[review.member] : undefined
  return (
    <div className="grid gap-5 text-sm wrap-anywhere">
      <div className="flex items-start justify-between gap-3 flex-wrap">
        <div>
          <p className="text-primary mb-1">Simulation only · One shared pool</p>
          <h1>{forward ? "Shared Forward" : "Recorded Replay"}</h1>
          <p className="mt-2">Account {id}</p>
        </div>
        <Button variant="outline" disabled={controls.busy} onClick={refresh}>
          Refresh
        </Button>
      </div>
      <section className="bg-surface border rounded-panel p-5 flex flex-wrap gap-6 justify-between">
        <div>
          <p>{blocked ? "Last verified available cash" : "Available"} · simulated USD</p>
          <p className="text-4xl font-semibold tracking-tight tabular-nums">
            {run.shared_spendable_usd}
          </p>
          <p>
            {run.reserved_usd} reserved · {state.fees_usd} fees
          </p>
        </div>
        <div>
          <h2>
            {paused
              ? "Restore hold"
              : forward
                ? state.supervised
                  ? "Monitoring enabled"
                  : "Monitoring off"
                : run.finished
                  ? "Replay finished"
                  : state.pending
                    ? "Match pending"
                    : "Ready for one step"}
          </h2>
          <p>
            {forward
              ? "Last poll · " +
                (state.last_poll_ms ? new Date(state.last_poll_ms).toISOString() : "Unknown")
              : "Simulated time · " + new Date(state.clock_ms).toISOString()}
          </p>
          {"asset_cap_usd" in run.request && (
            <p>Per outcome · {run.request.asset_cap_usd} simulated USD</p>
          )}
        </div>
      </section>
      <Exposure risk={run.exposure} />
      {state.pending && (
        <div>
          <strong>
            Pending {state.pending.order.side} · {state.pending.member}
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
          <Button variant="outline" disabled={disabled} onClick={() => controls.open("release")}>
            Release restore hold
          </Button>
        </Alert>
      )}
      {forward ? (
        <div className="grid gap-2">
          <p>
            Monitoring shows the saved setting. Check Operations for worker progress. Both members
            draw from the same cash.
          </p>
          <Button
            variant="outline"
            disabled={disabled || paused}
            onClick={() => controls.open(state.supervised ? "unsupervise" : "supervise")}
          >
            {state.supervised ? "Stop supervised reading" : "Start supervised reading"}
          </Button>
          {"observation_coverage" in run && (
            <div className="grid gap-1">
              <p>
                {run.state.poll_count} completed polls · {run.observation_coverage.partial_receipts}{" "}
                partial receipts · {run.state.omitted} omitted observations
              </p>
              {!!run.observation_coverage.earlier_unknown && (
                <p>
                  Earlier coverage unknown for {run.observation_coverage.earlier_unknown} polls.
                </p>
              )}
              {Object.entries(run.observation_coverage.wallets).map(
                ([leader, issue]) =>
                  issue && (
                    <p key={leader}>
                      Wallet <bdi>{leader}</bdi> · {issue.affected_receipts} affected reads ·{" "}
                      {issue.last_reason} · {new Date(issue.last_ms).toISOString()}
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
              {controls.pending.retryable && (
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
          {controls.current.request} · {controls.current.at} ·{" "}
          {controls.current.result ?? "Checking the result…"}
        </p>
      )}
      {controls.message && <p role="status">{controls.message}</p>}
      {(controls.commit.error || controls.step.error) && (
        <Alert>{(controls.commit.error ?? controls.step.error)?.message}</Alert>
      )}
      <div className="grid grid-cols-2 gap-4 @max-[42rem]:grid-cols-1">
        {Object.entries(config.members).map(([key, m]) => {
          const member = state.members[key]
          return (
            <section className="rounded-panel border bg-surface p-5 grid gap-2 min-w-0" key={key}>
              <h2>
                {m.name} · Frozen revision {m.revision}
              </h2>
              <p>Member {key}</p>
              <p>Wallet {m.leader}</p>
              <p>
                {policies[m.policy]} · {m.entry_usd} USD per buy · {m.budget_usd} USD budget
              </p>
              <strong>
                {member.available_usd} USD member allowance ·{" "}
                {member.paused ? "Paused" : "Entries enabled"}
              </strong>
              {"gap" in member && member.gap && <Alert>Coverage gap. Inspect the journal.</Alert>}
              {Object.entries(member.lots).map(([asset, lot]) => (
                <div key={asset} className="border-t py-2">
                  <p>
                    Outcome {asset} · {lot.shares} shares · Cost basis {lot.cost_basis_usd} USD
                  </p>
                  <p>Condition {lot.condition ?? "unknown"}</p>
                  <ExactEvidence value={lot} title="Payout and settlement evidence" />
                </div>
              ))}
              <Button
                variant="outline"
                disabled={disabled || paused}
                onClick={() => controls.open(member.paused ? "resume" : "pause", key)}
              >
                {member.paused ? "Resume member" : "Pause member"}
              </Button>
            </section>
          )
        })}
      </div>
      {review && (
        <section className="grid gap-2 border rounded-panel p-4 bg-surface">
          <h2>
            {descriptions[review.action][0]} · {forward ? "Forward" : "Replay"}
          </h2>
          <p>Account {id}</p>
          {selected && (
            <p>
              {selected.name} · revision {selected.revision} · Member {review.member}
            </p>
          )}
          <p>{descriptions[review.action][1]}</p>
          {review.action === "supervise" && "reader_slots" in config && (
            <p>
              {config.reader_slots} readers needed.{" "}
              {slots.data && !slots.error
                ? slots.data.occupied + " of " + slots.data.limit + " in use."
                : "Occupancy unknown."}{" "}
              Server admission decides.
            </p>
          )}
          {review.version !== run.version && (
            <Alert>Controls changed. Check the latest state before continuing.</Alert>
          )}
          <div className="flex gap-2">
            <Button
              disabled={blocked || review.version !== run.version || controls.busy}
              onClick={() => controls.commit.run(review)}
            >
              Confirm change
            </Button>
            <Button variant="ghost" onClick={controls.close}>
              Cancel
            </Button>
          </div>
        </section>
      )}
      <section>
        <h2>Decisions · newest first</h2>
        {end < total && (
          <Button variant="outline" onClick={() => pin(undefined)}>
            Show latest activity
          </Button>
        )}
        {!state.journal.length && (
          <p>No decisions recorded. This does not prove complete coverage.</p>
        )}
        {state.journal
          .slice(Math.max(0, end - limit), end)
          .reverse()
          .map((row, index) => {
            const source = lookup(row)
            return (
              <details
                key={end - index}
                className="py-2 border-b"
                onToggle={(event) => {
                  if (event.currentTarget.open) pin(end)
                }}
              >
                <summary className="min-h-target cursor-pointer py-3">
                  #{end - index} · {row.kind.replaceAll("_", " ")} · {row.financial_effect} ·{" "}
                  {new Date(row.booked_ms).toISOString()}
                </summary>
                {"member" in row && row.member && <p>Member {row.member}</p>}
                {"step_id" in row && row.step_id && <p>Recorded step {row.step_id}</p>}
                {row.financial_effect === "match" && (
                  <p>
                    Gross {row.gross_usd} · Fee {row.fee_usd} · Cash after {row.cash_after_usd} USD
                  </p>
                )}
                {row.financial_effect === "reserve" && (
                  <p>
                    Reserved {row.reserve_usd} simulated USD at approval. A match is a separate
                    posting.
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
              </details>
            )
          })}
        {end > limit && (
          <Button variant="ghost" onClick={() => more(limit + 20)}>
            Earlier decisions
          </Button>
        )}
      </section>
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
