import { useState } from "react"
import { download } from "@/platform/format/download"
import { Button, Field, Feedback } from "@/components/controls"
import { Evidence } from "@/components/evidence"
import type { Interval } from "@/domain/interval"
export function Export({ name, data }: { name: string; data: object }) {
  return (
    <Button
      icon="download"
      onClick={() =>
        download(
          new Blob([JSON.stringify(data, null, 2)], { type: "application/json" }),
          name + ".json"
        )
      }
    >
      Download report
    </Button>
  )
}
export function Dates({ choose }: { choose: (value?: Interval) => void }) {
  const [from, start] = useState(""),
    [through, end] = useState("")
  return (
    <div className="wflex">
      <Field label="From · UTC" type="date" value={from} onChange={(e) => start(e.target.value)} />
      <Field
        label="Through · UTC"
        type="date"
        value={through}
        onChange={(e) => end(e.target.value)}
      />
      <Button
        disabled={!from || !through || from > through}
        onClick={() => choose({ from, through })}
      >
        View period
      </Button>
      <Button
        onClick={() => {
          start("")
          end("")
          choose()
        }}
      >
        Latest
      </Button>
    </div>
  )
}
export function Journal<T>({ rows, label }: { rows: T[]; label: (row: T) => string }) {
  const [paused, freeze] = useState<T[]>(),
    [page, move] = useState(0)
  const source = paused ?? rows
  const newer = rows.length - source.length
  const start = page * 12
  return (
    <>
      <div className="wline">
        <h3>Journal · {source.length}</h3>
        <div className="wflex">
          <Button
            onClick={() => {
              freeze(paused ? undefined : rows)
              move(0)
            }}
          >
            {paused ? "Resume latest" : "Pause display"}
          </Button>
          <Button disabled={!page} onClick={() => move(page - 1)}>
            Earlier
          </Button>
          <Button disabled={(page + 1) * 12 >= source.length} onClick={() => move(page + 1)}>
            Later
          </Button>
        </div>
      </div>
      <Feedback>
        {paused
          ? "Display paused. Monitoring is unchanged." +
            (newer > 0 ? " New records available." : "")
          : ""}
      </Feedback>
      {source.slice(start, start + 12).map((row, i) => (
        <Evidence key={start + i} title={String(start + i + 1) + " · " + label(row)} value={row} />
      ))}
      {!rows.length && <p>No journal entries in this scope.</p>}
    </>
  )
}
