import { useState } from "react"
import { Title, Panel, Button, Feedback, Modal, Pair } from "@/components/controls"
import { Evidence } from "@/components/evidence"
import { Dates, Export, Journal } from "@/financial/reports"
import { independentStatus } from "@/domain/run"
import type { Interval } from "@/domain/interval"
import { useDirectory, usePage, useReport, useReportOffline } from "./state/use-report"
import {
  useControlActivity,
  useControls,
  type ControlActivity,
  type Run,
} from "./state/use-controls"
function Current({
  run,
  activity,
  blocked,
}: {
  run: Run
  activity: ControlActivity
  blocked: boolean
}) {
  const c = useControls(run, activity, blocked)
  const review = c.review
  const busy = blocked || c.submit.isPending || (!!c.current && !c.current.result)
  return (
    <Panel title={independentStatus(run)}>
      <Pair label="Monitoring">{run.state.supervised ? "On" : "Off"}</Pair>
      <Pair label="Simulated available">{run.spendable_usd} USD</Pair>
      <Pair label="Reserved">{run.state.reserved} USD</Pair>
      <Pair label="Fees">{run.state.fees} USD</Pair>
      <Pair label="Pending settlement">{run.pending_settlement_usd} USD</Pair>
      <Pair label="Entry limit">
        {run.resume_blocker ||
          run.entry_capacity.hold ||
          run.entry_capacity.remaining_approvals + " approvals remaining"}
      </Pair>
      <p className="notice">Pausing entries and stopping monitoring do not close exposure.</p>
      {run.config.source === "public" && (
        <div className="wflex">
          <Button
            disabled={busy}
            onClick={() => c.open(run.state.supervised ? "unsupervise" : "supervise")}
          >
            {run.state.supervised ? "Stop monitoring" : "Start monitoring"}
          </Button>
          <Button
            disabled={busy || (run.state.paused && !!run.resume_blocker)}
            onClick={() => c.open(run.state.paused ? "resume" : "pause")}
          >
            {run.state.paused ? "Resume entries" : "Pause entries"}
          </Button>
        </div>
      )}
      <Feedback busy={c.submit.isPending} error={c.submit.error}>
        {c.current?.result}
      </Feedback>
      <Evidence title="Last decision" value={run.latest_decision} />
      <Evidence title="Observations and coverage" value={run.observation_coverage} />
      <Evidence title="Open exposure and commitments" value={run.state} />
      {review && (
        <Modal
          title={"Review " + review.action}
          close={c.close}
          actions={
            <Button
              disabled={busy || run.control_version !== review.version}
              onClick={() => void c.submit.run(review.action)}
            >
              Confirm {review.action}
            </Button>
          }
        >
          <code>{run.run}</code>
          <p>
            {run.config.leader} · {run.spendable_usd} simulated USD available.
          </p>
          <p>
            Monitoring reads public activity. Entry permission is a separate control. Existing
            commitments remain.
          </p>
          {run.control_version !== review.version && (
            <p role="alert">State changed. Review the current run again.</p>
          )}
          <Evidence title="Reader capacity" value={c.slots.data} />
        </Modal>
      )}
    </Panel>
  )
}
function Report({ id, activity }: { id: string; activity: ControlActivity }) {
  const [dates, select] = useState<Interval>()
  const { query, lastVerified: run } = useReport(id, dates)
  const offline = useReportOffline()
  return (
    <>
      <Panel
        title="Independent simulation"
        tools={
          <Button icon="refresh-cw" onClick={() => void query.refetch()}>
            Refresh
          </Button>
        }
      >
        <code>{id}</code>
        <Feedback busy={query.isFetching} error={query.error}>
          {offline ? "Offline. Earlier records only." : ""}
        </Feedback>
        {run && (
          <>
            <Pair label="Trader">{run.config.leader}</Pair>
            <Pair label="Original budget">{run.config.budget} simulated USD</Pair>
            {run.config.draft && (
              <Pair label="Frozen draft">
                {run.config.draft.name} · {run.config.draft.id} · Revision{" "}
                {run.config.draft.revision}
              </Pair>
            )}
            <Evidence title="Frozen terms" value={run.config} />
          </>
        )}
        <Dates choose={select} />
      </Panel>
      {run && (
        <>
          {"period" in run ? (
            <Panel title={run.period.first_utc + " – " + run.period.last_utc + " UTC"}>
              <Evidence title="Period totals and simulated equity" value={run.period} />
            </Panel>
          ) : (
            <Current
              run={run}
              blocked={!!dates || !!query.error || query.isFetching || offline}
              activity={activity}
            />
          )}
          <Panel
            key={JSON.stringify([id, dates?.from, dates?.through])}
            title="Evidence"
            tools={<Export name={"independent-" + id} data={run} />}
          >
            <Journal rows={run.journal} label={(entry) => entry.kind.replaceAll("_", " ")} />
            <Evidence value={run.intents} title="Order intents and outcomes" />
          </Panel>
        </>
      )}
    </>
  )
}
export function Independent({
  initial,
  select,
  build,
}: {
  initial?: string
  select: (id: string) => void
  build: () => void
}) {
  const page = usePage()
  const directory = useDirectory(page.cursor),
    activity = useControlActivity()
  const data = directory.data
  return (
    <>
      <Title
        tools={
          <Button icon="drafting-compass" onClick={build}>
            Open Builder
          </Button>
        }
      >
        Independent
      </Title>
      <div className="dataGrid">
        <Panel
          title="Shadow runs"
          tools={<Button onClick={() => void directory.refetch()}>Refresh list</Button>}
        >
          <Feedback error={directory.error} busy={directory.isFetching} />
          {data && !data.runs.length && <p>No runs yet. Review a saved strategy in Builder.</p>}
          {data?.runs.map((r) => (
            <div key={r.id} className="wrow">
              <div className="wstack">
                <b>
                  {r.name} · {r.source}
                </b>
                <code>{r.id}</code>
                <small>
                  {r.leader} · {r.paused ? "Entries paused" : "Check current permission"}
                  {r.gap ? " · Coverage gap" : ""}
                </small>
              </div>
              <Button aria-pressed={r.id === initial} onClick={() => select(r.id)}>
                Inspect run
              </Button>
            </div>
          ))}
          <div className="wflex">
            {page.cursor && <Button onClick={page.back}>Previous</Button>}
            {data?.next_cursor && (
              <Button
                disabled={page.cycle(data.next_cursor)}
                onClick={() => page.more(data.next_cursor!)}
              >
                Next
              </Button>
            )}
          </div>
        </Panel>
        <div>
          {initial ? (
            <Report key={initial} id={initial} activity={activity} />
          ) : (
            <Panel title="Run details">
              <p>Choose a run to inspect its terms, commitments and journal.</p>
            </Panel>
          )}
        </div>
      </div>
    </>
  )
}
