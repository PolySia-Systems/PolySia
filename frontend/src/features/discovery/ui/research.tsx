import { useEffect, useRef, useState } from "react"
import { Button, Field, Feedback, Modal, Pair } from "@/components/controls"
import { Evidence } from "@/components/evidence"
import { assessAmounts, policies, type Plan } from "@/domain/strategy"
import { researchPick, type Target } from "@/domain/target"
import type { Scope } from "../model/scope"
import { trialOptions } from "../model/scope"
import { screen, useBudgetVisit, pageLimit } from "../state/budget"
import type { Board } from "../model/markets"
import type { useSample } from "../state/use-sample"
import { useReview } from "../state/use-review"
import { fields, ids } from "../model/columns"
import type { Columns } from "../state/use-columns"

export function Budget({
  scope,
  build,
  close,
}: {
  scope: Scope
  build: (t: Target) => void
  close: () => void
}) {
  const { values, edit, batches, show } = useBudgetVisit(scope)
  const checks = assessAmounts(values)
  const active = useRef<AbortController>(undefined)
  const [error, fail] = useState<unknown>(),
    [busy, wait] = useState(false)
  useEffect(() => () => active.current?.abort(), [])
  function change(patch: Partial<Plan>) {
    active.current?.abort()
    wait(false)
    edit({ ...values, ...patch })
    show([])
    fail(undefined)
  }
  async function run() {
    if (!checks.plan || busy) return
    const request = new AbortController()
    active.current = request
    wait(true)
    fail(undefined)
    try {
      const batch = await screen(scope, checks.plan, batches, request.signal)
      if (!request.signal.aborted) show([...batches, batch])
    } catch (e) {
      if (!request.signal.aborted) fail(e)
    } finally {
      if (!request.signal.aborted) wait(false)
    }
  }
  return (
    <Modal title="Start with a budget" wide close={close}>
      <p>
        Screen up to three active Predictions wallets per page. Simulated USD only. No account
        debit.
      </p>
      <div className="wflex">
        <Field
          label="Budget"
          unit="USD"
          value={values.budget_usd}
          onChange={(e) => change({ budget_usd: e.target.value })}
        />
        <Field
          label="Per entry"
          unit="USD"
          value={values.entry_usd}
          onChange={(e) => change({ entry_usd: e.target.value })}
        />
        <select
          className="wselect"
          aria-label="Exit policy"
          value={values.policy}
          onChange={(e) => change({ policy: e.target.value as Plan["policy"] })}
        >
          {Object.entries(policies).map(([v, t]) => (
            <option key={v} value={v}>
              {t}
            </option>
          ))}
        </select>
      </div>
      <p className="notice">
        {scope.family !== "predictions"
          ? "Choose Predictions first."
          : checks.budget || checks.entry}
      </p>
      <Button
        className="btn primary"
        disabled={
          !checks.plan ||
          scope.family !== "predictions" ||
          busy ||
          batches.length >= pageLimit ||
          (!!batches.length && !batches.at(-1)?.board.next_cursor)
        }
        onClick={() => void run()}
      >
        {batches.length ? "Check next page" : "Check matches"}
      </Button>
      <Feedback error={error} busy={busy} />
      {batches.map(({ board, result, duplicate, skipped, unscreened }) => (
        <section key={board.observed_at + board.rows[0]?.address}>
          <p>
            {board.observed_at} · {duplicate} duplicates · {skipped} skipped · {unscreened}{" "}
            unscreened
          </p>
          {result?.results.map((row) => (
            <div key={row.address} className="wrow">
              <div className="wstack">
                <code>{row.address}</code>
                <b>{row.reason}</b>
                <Evidence title="Budget evidence" value={row} />
              </div>
              <Button
                onClick={() =>
                  build({
                    origin: "Budget search",
                    picks: [researchPick(row.address, board)],
                    search: { result, wallet: row.address },
                  })
                }
              >
                Review in Builder
              </Button>
            </div>
          ))}
        </section>
      ))}
    </Modal>
  )
}

export function Research({ d, close }: { d: ReturnType<typeof useSample>; close: () => void }) {
  const [limit, set] = useState("")
  const { limits, trial, status, pending } = d
  return (
    <Modal title="Research tools" wide close={close}>
      <p>
        Bound the public reads and duration. Recorded copies are simulations and cannot place
        orders.
      </p>
      <fieldset disabled={pending || !!d.uncertain} style={{ border: 0, padding: 0, minWidth: 0 }}>
        <div className="wflex">
          {(["units", "cycles", "minutes"] as const).map((field, i) => (
            <Field
              key={field}
              label={["Read attempts", "Checks", "Minutes"][i]}
              type="number"
              min={1}
              value={limits[field]}
              onChange={(e) => d.setLimits({ ...limits, [field]: Number(e.target.value) })}
            />
          ))}
        </div>
        {(["enrich", "settlements"] as const).map((key, i) => (
          <label className="tick" key={key}>
            <input
              type="checkbox"
              checked={limits[key]}
              onChange={() => d.setLimits({ ...limits, [key]: !limits[key] })}
            />
            {["Include dated history", "Check market outcomes"][i]}
          </label>
        ))}
        <label className="tick">
          <input
            type="checkbox"
            checked={!!trial}
            disabled={!status}
            onChange={() => {
              if (trial) d.setTrial()
              else {
                d.setLimits({ ...limits, ...trialOptions })
                d.setTrial({
                  max_runs: 3,
                  policy: "hold_to_resolution",
                  budget_usd: "",
                  entry_usd: "",
                })
              }
            }}
          />
          Test copies on supplied recordings · Hold to resolution
        </label>
        {trial && (
          <div className="wflex">
            <Field
              label="Simulated budget"
              unit="USD"
              value={trial.budget_usd}
              onChange={(e) => d.setTrial({ ...trial, budget_usd: e.target.value })}
            />
            <Field
              label="Per entry"
              unit="USD"
              value={trial.entry_usd}
              onChange={(e) => d.setTrial({ ...trial, entry_usd: e.target.value })}
            />
            <Field
              label="Maximum runs"
              type="number"
              value={trial.max_runs}
              onChange={(e) => d.setTrial({ ...trial, max_runs: Number(e.target.value) })}
            />
          </div>
        )}
      </fieldset>
      {d.directoryFailed ? (
        <p role="alert">
          Research access unverified. Refresh before starting or changing a search.
        </p>
      ) : (
        status &&
        !status.can_start && (
          <p>New research unavailable. Check existing searches and read capacity.</p>
        )
      )}
      <Feedback busy={pending} error={d.error} retry={() => void d.refresh()}>
        {d.limitIssue || d.assessment?.budget || d.assessment?.entry}
      </Feedback>
      <Button
        className="btn primary"
        disabled={
          !status?.can_start ||
          d.directoryFailed ||
          pending ||
          !!d.uncertain ||
          !!d.limitIssue ||
          (!!trial && !d.assessment?.plan)
        }
        onClick={() => void d.scan()}
      >
        Start research
      </Button>
      {d.uncertain && (
        <p role="alert">
          Result unknown. Check the original request before starting again.{" "}
          <code>{d.uncertain.reference}</code>
          <Button
            disabled={pending}
            onClick={() => {
              if (d.uncertain) void d.check(d.uncertain.reference)
            }}
          >
            Check original request
          </Button>
          {d.retry && (
            <Button disabled={pending} onClick={() => void d.retry?.()}>
              Retry identical research request
            </Button>
          )}
        </p>
      )}
      {status?.history.length ? (
        <Field
          label="New attempt ceiling for the selected search"
          value={limit}
          onChange={(e) => set(e.target.value)}
        />
      ) : null}
      {status?.history.map((g) => (
        <div className="wrow" key={g.search}>
          <div className="wstack">
            <code>{g.search}</code>
            <b>
              {g.phase} · {g.completed}/{g.cycles} checks
            </b>
            <small>
              {g.used}/{g.ceiling} attempts · {g.reason}
            </small>
          </div>
          <div className="wflex">
            <Button
              disabled={!g.available || pending || !!d.uncertain}
              onClick={() => {
                void d.check(g.search)
                close()
              }}
            >
              Open
            </Button>
            {g.actions?.map((action) =>
              action === "stop" || action === "resume" ? (
                <Button
                  key={action}
                  disabled={pending || !!d.uncertain || d.directoryFailed}
                  onClick={() => void d.change(action, g.search, g.generation)}
                >
                  {action === "stop" ? "Stop" : "Resume"}
                </Button>
              ) : action === "limit" ? (
                <Button
                  key={action}
                  disabled={
                    pending ||
                    !!d.uncertain ||
                    d.directoryFailed ||
                    !/^[1-9]\d*$/.test(limit) ||
                    !Number.isSafeInteger(Number(limit))
                  }
                  onClick={() => void d.limit(g.search, g.generation, Number(limit))}
                >
                  Apply ceiling
                </Button>
              ) : null
            )}
          </div>
        </div>
      ))}
    </Modal>
  )
}
export function BuyerReview({
  sample,
  addresses,
}: {
  sample: NonNullable<Board["discovery"]>
  addresses: string[]
}) {
  const read = useReview(sample, addresses)
  return (
    <>
      <Feedback busy={read.isFetching} error={read.error} retry={() => void read.refetch()} />
      {read.data && (
        <>
          <Pair label="Research observed">{read.data.observed_at}</Pair>
          <Evidence title="Buyer decisions and outcomes" value={read.data} />
        </>
      )}
    </>
  )
}
export function Configure({ columns: c }: { columns: Columns }) {
  const { staged, editor } = c
  return (
    <Modal
      title="Columns"
      close={c.close}
      actions={
        <>
          <Button onClick={c.close}>
            {editor.pending || editor.busy ? "Close and keep request" : "Cancel"}
          </Button>
          <Button
            className="btn primary"
            disabled={editor.busy || !!editor.pending || editor.conflict || c.blocked}
            onClick={() => void c.apply()}
          >
            Apply columns
          </Button>
        </>
      }
    >
      <p>Personal Predictions layout. Identity stays visible.</p>
      <label>
        Pin beside trader{" "}
        <select
          className="wselect"
          disabled={editor.busy || !!editor.pending}
          value={staged.pinned ?? ""}
          onChange={(e) =>
            c.change({ ...staged, pinned: ids.find((id) => id === e.target.value) ?? null })
          }
        >
          <option value="">None</option>
          {staged.order
            .filter((k) => k !== "wallet" && !staged.hidden.includes(k))
            .map((k) => (
              <option key={k} value={k}>
                {fields[k][0]}
              </option>
            ))}
        </select>
      </label>
      {ids.map((id) => (
        <label key={id} className="tick">
          <input
            type="checkbox"
            checked={!staged.hidden.includes(id)}
            disabled={
              editor.busy ||
              !!editor.pending ||
              id === "wallet" ||
              staged.pinned === id ||
              staged.sort === id
            }
            onChange={(e) =>
              c.change({
                ...staged,
                hidden: e.target.checked
                  ? staged.hidden.filter((k) => k !== id)
                  : [...staged.hidden, id],
              })
            }
          />
          {fields[id][0]}
        </label>
      ))}
      <Feedback error={editor.error} busy={editor.busy}>
        {editor.message}
      </Feedback>
      {editor.pending && (
        <Button disabled={editor.busy} onClick={() => void editor.check()}>
          Check saved settings
        </Button>
      )}
      {editor.pending?.retry && !editor.conflict && (
        <Button disabled={editor.busy || c.blocked} onClick={() => void editor.retry()}>
          Retry identical settings
        </Button>
      )}
      {!editor.pending && editor.conflict && (
        <Button onClick={editor.reset}>Use current settings</Button>
      )}
    </Modal>
  )
}
