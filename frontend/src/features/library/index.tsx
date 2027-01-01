import { useState } from "react"
import { Title, Panel, Field, Button, Feedback, Pair } from "@/components/controls"
import { Evidence } from "@/components/evidence"
import { savedTarget, type Target } from "@/domain/target"
import { useSaved, useBookmark, type Saved } from "./state/use-library"
type Build = (t: Target) => void
function Bookmark({ record, build, visible }: { record: Saved; build: Build; visible: boolean }) {
  const b = useBookmark(record)
  if (!visible) return null
  return (
    <Panel title={record.name + " · Revision " + record.revision}>
      <code>{record.address}</code>
      <p className="notice">
        {record.family} · {record.evidence.source} · {record.evidence.observed_at}
      </p>
      <Pair label="Original PnL">
        {record.evidence.pnl ?? "Unavailable"} {record.evidence.definitions.pnl.unit}
      </Pair>
      <Evidence title="Saved standing" value={record.evidence} />
      <div className="wflex">
        <Button disabled={b.comparison.isFetching} onClick={b.review}>
          Compare with current standing
        </Button>
        {record.family === "predictions" && (
          <Button onClick={() => build(savedTarget(record))}>Open Builder</Button>
        )}
      </div>
      {b.show && (
        <>
          <Feedback busy={b.comparison.isFetching} error={b.comparison.error} />
          {b.comparison.data && <Evidence title="Dated comparison" value={b.comparison.data} />}
        </>
      )}
      <div className="dataGrid">
        <Field
          disabled={b.busy || !!b.pending}
          label="Label"
          value={b.input.label ?? ""}
          {...b.text.field((label) => b.update({ label }))}
        />
        <Field
          disabled={b.busy || !!b.pending}
          label="Research note"
          value={b.input.note ?? ""}
          {...b.text.field((note) => b.update({ note }))}
        />
      </div>
      <label className="tick">
        <input
          type="checkbox"
          disabled={b.busy || !!b.pending}
          checked={b.input.visible}
          onChange={(e) => b.update({ visible: e.target.checked })}
        />
        Show in Library
      </label>
      <Feedback busy={b.busy} error={b.error}>
        {b.text.warning || b.message}
      </Feedback>
      {b.conflict && !b.pending && (
        <div role="alert" className="notice wstack">
          <strong>This record changed. Compare both revisions before resolving.</strong>
          {(
            [
              ["Your edit from revision ", b.input],
              ["Saved revision ", b.current],
            ] as const
          ).map(([label, entry]) => (
            <div key={label}>
              <b>
                {label}
                {entry.revision}
              </b>
              <Pair label="Label">
                <bdi>{entry.label || "No label"}</bdi>
              </Pair>
              <Pair label="Research note">
                <bdi style={{ whiteSpace: "pre-wrap", overflowWrap: "anywhere" }}>
                  {entry.note || "No note"}
                </bdi>
              </Pair>
              <Pair label="Visibility">{entry.visible ? "Current" : "Archived"}</Pair>
            </div>
          ))}
          <p>
            Changes to separate fields are combined. Choose which values to use for conflicting
            fields. Review before saving.
          </p>
          <div className="wflex">
            <Button disabled={b.busy} onClick={() => b.rebase(false)}>
              Use latest values
            </Button>
            <Button disabled={b.busy} onClick={() => b.rebase(true)}>
              Review my changes
            </Button>
          </div>
        </div>
      )}
      {b.pending ? (
        <>
          <Button disabled={b.busy} onClick={() => void b.check()}>
            Check saved record
          </Button>
          {b.pending.retry && !b.conflict && (
            <Button disabled={b.busy} onClick={() => void b.retry()}>
              Retry identical changes
            </Button>
          )}
        </>
      ) : (
        <Button
          disabled={!b.changed || b.busy || b.conflict || !!b.text.warning}
          onClick={() => void b.save()}
        >
          Save changes
        </Button>
      )}
    </Panel>
  )
}
export function Library({ active, build }: { active: boolean; build: Build }) {
  const saved = useSaved(active)
  const [archived, show] = useState(false)
  const rows = saved.data?.filter((s) => s.visible !== archived)
  return (
    <>
      <Title
        tools={
          <Button onClick={() => show(!archived)}>
            {archived ? "Show current" : "Show archived"}
          </Button>
        }
      >
        Library
      </Title>
      <Feedback error={saved.error} busy={saved.isFetching} retry={() => void saved.refetch()} />
      {rows && !rows.length && (
        <Panel title={archived ? "No archived records" : "No saved traders"}>
          <p>Open a trader in Discovery and check their standing to save dated evidence.</p>
        </Panel>
      )}
      {saved.data?.map((r) => (
        <Bookmark
          key={r.family + r.address}
          record={r}
          build={build}
          visible={active && !saved.error && r.visible !== archived}
        />
      ))}
    </>
  )
}
