import { useState } from "react"
import { Title, Panel, Field, Button, Pair, Modal, Feedback } from "@/components/controls"
import { Evidence } from "@/components/evidence"
import { Journal, Dates, Export } from "@/financial/reports"
import { memberSummary } from "@/domain/run"
import type { Interval } from "@/domain/interval"
import { allocationNote, pairName, decisionLabel } from "./model/decision"
import {
  useAccount,
  useStart,
  useStepHistory,
  useList,
  usePeriod,
  usePage,
  useCommands,
  useReportOffline,
  type Account,
  type Steps,
} from "./state/use-accounts"
import { startRequest } from "./state/start-request"

type Form = Parameters<typeof startRequest>[1]
const initial: Form = {
  mode: "forward",
  chosen: ["", ""],
  cash: "",
  weights: ["", ""],
  cap: "",
  source: "",
  window: "",
  tape: "",
  start: "",
}
function Start({ active, open }: { active: boolean; open: (id: string) => void }) {
  const s = useStart(active)
  const [form, change] = useState(initial)
  const [issue, tell] = useState("")
  const waiting = s.commit.isPending || s.review.isPending || s.check.isPending
  function edit(patch: Partial<Form>) {
    if (waiting || s.pending) return
    s.clear()
    tell("")
    change({ ...form, ...patch })
  }
  function preview() {
    const input = startRequest(s, form)
    if ("message" in input) {
      tell(input.message)
      return
    }
    tell("")
    void s.review.run(input)
  }
  const intent = s.pending ?? s.proposal
  const review = intent?.review
  const stale = intent?.request.drafts.some(
    ([id, revision]) => !s.drafts.data?.some((d) => d.id === id && d.revision === revision)
  )
  return (
    <Panel title="Shared simulation">
      <p className="notice">
        Freeze two saved revisions. Shared Forward follows public activity. Replay uses a recording.
        Neither mode can submit an external order.
      </p>
      <fieldset disabled={!!s.pending || waiting}>
        <div className="wflex">
          {(["forward", "recorded", "tape"] as const).map((mode, i) => (
            <Button key={mode} aria-pressed={mode === form.mode} onClick={() => edit({ mode })}>
              {["Forward", "Recorded replay", "Supplied replay"][i]}
            </Button>
          ))}
        </div>
        {([0, 1] as const).map((i) => (
          <div key={i}>
            <label className="wstack">
              Member {i + 1}
              <select
                className="wselect"
                value={form.chosen[i]}
                onChange={(e) => {
                  const chosen: [string, string] = [...form.chosen]
                  chosen[i] = e.target.value
                  edit({ chosen })
                }}
              >
                <option value="">Choose a saved draft</option>
                {s.drafts.data?.map((d) => (
                  <option key={d.id} value={d.id}>
                    {d.name} · Revision {d.revision} · {d.id}
                  </option>
                ))}
              </select>
            </label>
            {form.mode !== "recorded" && (
              <Field
                label={"Member " + (i + 1) + " weight (optional)"}
                unit="%"
                value={form.weights[i]}
                onChange={(e) => {
                  const weights: [string, string] = [...form.weights]
                  weights[i] = e.target.value
                  edit({ weights })
                }}
              />
            )}
          </div>
        ))}
        <Field
          label="Shared cash"
          unit="Simulated USD"
          value={form.cash}
          onChange={(e) => edit({ cash: e.target.value })}
        />
        {form.mode === "forward" ? (
          <Field
            label="Per-outcome cap"
            unit="USD"
            value={form.cap}
            onChange={(e) => edit({ cap: e.target.value })}
          />
        ) : form.mode === "recorded" ? (
          <>
            <Field
              label="Independent run ID"
              value={form.source}
              onChange={(e) => edit({ source: e.target.value, window: "", record: undefined })}
            />
            <Button
              disabled={!/^[a-f0-9-]{36}$/.test(form.source)}
              onClick={async () => {
                const record = await s.check.run(form.source)
                if (record) edit({ record, window: "" })
              }}
            >
              Inspect recording
            </Button>
            <label>
              Recorded window{" "}
              <select
                value={form.window}
                className="wselect"
                onChange={(e) => edit({ window: e.target.value })}
              >
                <option value="">Select recording</option>
                {form.record?.windows.map((w) => (
                  <option key={w.digest} value={w.digest}>
                    {w.first_seq} – {w.last_seq} · {w.digest}
                  </option>
                ))}
              </select>
            </label>
          </>
        ) : (
          <>
            <Field
              label="Start time"
              unit="Unix ms"
              value={form.start}
              onChange={(e) => edit({ start: e.target.value })}
            />
            <label className="wstack">
              Supplied recording JSON
              <textarea
                rows={5}
                value={form.tape}
                onChange={(e) => edit({ tape: e.target.value })}
              />
            </label>
          </>
        )}
        <Button
          className="btn primary"
          disabled={!s.drafts.data || s.drafts.isFetching}
          onClick={preview}
        >
          Review simulation
        </Button>
      </fieldset>
      <Feedback
        error={s.drafts.error || s.check.error || s.review.error || s.commit.error}
        busy={waiting}
      >
        {issue || s.status}
      </Feedback>
      {s.found && <Button onClick={() => open(s.found!)}>Open simulation</Button>}
      {intent && review && !s.found && (
        <>
          <Pair label="ID">{review.shared_account_id}</Pair>
          <Pair label="Cash">{review.cash} simulated USD</Pair>
          {Object.entries(review.members).map(([id, m]) => (
            <div className="wrow" key={id}>
              <div className="wstack">
                <b>
                  {m.name} · Revision {m.revision}
                </b>
                <code>{m.leader}</code>
                <small>{id}</small>
              </div>
              <b>
                {m.allocation_usd} USD · {m.weight ? m.weight + "%" : "Shared"}
              </b>
            </div>
          ))}
          <p>{allocationNote(review.members, review.cash)}</p>
          <Evidence title="Frozen terms and exposure" value={review} />
          {s.pending ? (
            <>
              <p role="alert">Verify the original account before another start.</p>
              <Button
                disabled={waiting}
                onClick={() => void s.commit.run({ intent, dispatch: false })}
              >
                Check original account
              </Button>
              {s.retryable && (
                <Button
                  disabled={waiting}
                  onClick={() => void s.commit.run({ intent, dispatch: true })}
                >
                  Retry same request
                </Button>
              )}
            </>
          ) : (
            <>
              {stale && <p role="alert">A member changed. Review the current drafts again.</p>}
              <Button
                disabled={waiting || stale || !!s.drafts.error || s.drafts.isFetching}
                onClick={() => void s.commit.run({ intent, dispatch: true })}
              >
                Create simulation
              </Button>
            </>
          )}
        </>
      )}
    </Panel>
  )
}
function Report({ run, steps, blocked }: { run: Account; steps: Steps; blocked: boolean }) {
  const c = useCommands(run, steps, blocked)
  const [dates, choose] = useState<Interval>()
  const period = usePeriod(run, dates)
  const { state, config } = run,
    review = c.review
  const busy = blocked || c.busy || !!c.pending
  return (
    <>
      <Panel
        title={pairName(config.members)}
        tools={<Export name={"shared-" + run.shared_account_id} data={run} />}
      >
        <code>{run.shared_account_id}</code>
        <Pair label="Snapshot">{config.snapshot_sha256}</Pair>
        <Pair label="Simulated available">{run.shared_spendable_usd} USD</Pair>
        <Pair label="Reserved">{run.reserved_usd} USD</Pair>
        <Pair label="Fees">{state.fees_usd} USD</Pair>
        {state.restore_hold && (
          <div role="alert">
            Recovery hold. Review existing commitments before release.{" "}
            <Button disabled={busy} onClick={() => c.open("release")}>
              Review release
            </Button>
          </div>
        )}
        {run.resume_blocker && <p role="alert">{run.resume_blocker}</p>}
        {"supervised" in state ? (
          <>
            <Pair label="Monitoring">{state.supervised ? "On" : "Off"}</Pair>
            <Pair label="Last observation">
              {state.last_poll_ms ? new Date(state.last_poll_ms).toISOString() : "None yet"}
            </Pair>
            <Button
              disabled={busy}
              onClick={() => c.open(state.supervised ? "unsupervise" : "supervise")}
            >
              {state.supervised ? "Stop monitoring" : "Start monitoring"}
            </Button>
          </>
        ) : (
          <Pair label="Replay">{run.finished ? "Finished" : "In progress"}</Pair>
        )}
        {Object.entries(config.members).map(([id, m]) => (
          <div key={id} className="wrow">
            <div className="wstack">
              <b>
                {m.name} · Revision {m.revision}
              </b>
              <code>{m.leader}</code>
              <small>{id}</small>
            </div>
            <span>{state.members[id].paused ? "Entries paused" : "Entries enabled"}</span>
            <Button
              disabled={busy || run.finished || (state.members[id].paused && !!run.resume_blocker)}
              onClick={() => c.open(state.members[id].paused ? "resume" : "pause", id)}
            >
              {state.members[id].paused ? "Resume entries" : "Pause entries"}
            </Button>
          </div>
        ))}
        {c.pending ? (
          <div role="alert">
            Unconfirmed step · {c.pending.step_id}{" "}
            <Button disabled={c.busy} onClick={() => void c.step.run("check")}>
              Check step
            </Button>
            {c.pending.retryable && (
              <Button disabled={blocked || c.busy} onClick={() => void c.step.run("retry")}>
                Retry same step
              </Button>
            )}
            {c.acknowledge && <Button onClick={c.acknowledge}>Keep unattributed</Button>}
          </div>
        ) : (
          !run.finished &&
          !("supervised" in state) && (
            <Button
              disabled={busy || state.restore_hold}
              onClick={() => void c.step.run(undefined)}
            >
              Advance one decision
            </Button>
          )
        )}
        <Feedback error={c.commit.error || c.step.error} busy={c.busy}>
          {c.message || c.current?.result}
        </Feedback>
        <Evidence title="Frozen strategy terms" value={config} />
        <Evidence title="Remaining exposure" value={run.exposure} />
        {review && (
          <Modal
            title={"Review " + review.action}
            close={c.close}
            actions={
              <Button
                disabled={busy || review.version !== run.version}
                onClick={() => void c.commit.run(review)}
              >
                Confirm {review.action}
              </Button>
            }
          >
            <code>{run.shared_account_id}</code>
            <p>
              {review.member ?? "Shared account"} · {run.shared_spendable_usd} simulated USD
              available.
            </p>
            <p>
              Monitoring changes pause both entry permissions. Existing positions remain. Check
              pending orders and held funds separately.
            </p>
            {review.version !== run.version && (
              <p role="alert">State changed. Review the current account again.</p>
            )}
          </Modal>
        )}
      </Panel>
      <Panel title="Decision history">
        <Journal rows={state.journal} label={decisionLabel} />
        <Dates choose={choose} />
        <Feedback error={period.query.error} busy={period.query.isFetching} />
        {period.data && (
          <>
            <Evidence title="Dated simulation report" value={period.data} />
            <Export name="shared-period" data={period.data} />
          </>
        )}
      </Panel>
    </>
  )
}
function Selected({ id, steps }: { id: string; steps: Steps }) {
  const read = useAccount(id, false),
    offline = useReportOffline()
  return (
    <>
      <Button onClick={() => void read.refetch()}>Refresh simulation</Button>
      <Feedback error={read.error} busy={read.isFetching}>
        {offline && "Offline. Earlier snapshot only."}
      </Feedback>
      {read.data && (
        <Report
          run={read.data}
          steps={steps}
          blocked={offline || !!read.error || read.isFetching}
        />
      )}
    </>
  )
}
export function Shared({
  active,
  selected,
  open,
}: {
  active: boolean
  selected?: string
  open: (id: string) => void
}) {
  const p = usePage(),
    list = useList(p.cursor, active),
    steps = useStepHistory()
  return (
    <>
      <Title>Forward &amp; Replay</Title>
      <div className="dataGrid">
        <div>
          <Start active={active} open={open} />
        </div>
        <div>
          <Panel title="Shared accounts">
            <Feedback error={list.error} busy={list.isFetching} retry={() => void list.refetch()} />
            {list.data?.accounts.map((a) => (
              <div className="wrow" key={a.id}>
                <div className="wstack">
                  <b>{pairName(a.members)}</b>
                  <code>{a.id}</code>
                  {Object.keys(a.members).map((id) => (
                    <small key={id}>
                      {a.members[id].name} · {memberSummary(a, id)}
                    </small>
                  ))}
                </div>
                <Button onClick={() => open(a.id)}>Open account</Button>
              </div>
            ))}
            {p.cursor && <Button onClick={p.back}>Previous</Button>}
            {list.data?.next_cursor && (
              <Button onClick={() => p.more(list.data!.next_cursor!)}>Next</Button>
            )}
          </Panel>
          {active && selected && <Selected key={selected} id={selected} steps={steps} />}
        </div>
      </div>
    </>
  )
}
