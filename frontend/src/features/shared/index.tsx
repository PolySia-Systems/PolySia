import { useState } from "react"
import { Input } from "@/components/ui/input"
import { Button } from "@/components/ui/button"
import { ReadFailure } from "@/components/controls"
import { ControlNotices } from "@/workspace/control-notices"
import { WorkspaceNotice } from "@/workspace/shell"
import { Alert } from "@/components/ui/alert"
import { OfflineReport } from "@/financial/report"
import {
  useReportOffline,
  useStart,
  useAccount,
  useList,
  useStepHistory,
  type Steps,
} from "./state/use-accounts"
import { Start } from "./ui/start"
import { Detail } from "./ui/detail"

function Account({ id, steps }: { id: string; steps: Steps }) {
  const query = useAccount(id)
  const offline = useReportOffline() || query.isPaused
  return (
    <>
      {offline ? (
        <OfflineReport />
      ) : (
        query.isPending && <p role="status">Reading shared account…</p>
      )}
      {query.error && (
        <ReadFailure error={query.error} retained={!!query.data} retry={() => query.refetch()} />
      )}
      {query.data && (
        <Detail
          run={query.data}
          steps={steps}
          blocked={offline || !!query.error || query.isFetching}
          refresh={() => query.refetch()}
        />
      )}
    </>
  )
}
export default function Shared({
  id,
  open,
  back,
  origin,
  active,
  visit,
  directory,
  remember,
  resume,
}: {
  id?: string
  open: (id: string) => void
  back: () => void
  origin?: string
  active: boolean
  visit: string
  directory?: { pages: string[]; filter: string }
  remember: (view: { pages: string[]; filter: string }) => void
  resume: () => void
}) {
  const initial = { visit, pages: directory?.pages ?? [], filter: directory?.filter ?? "" }
  const [view, save] = useState(initial)
  if (active && !id && view.visit !== visit) save(initial)
  const { pages, filter: reference } = view
  const lookup = reference.trim().toLowerCase()
  function set(next: string[], filter = reference) {
    remember({ pages: next, filter })
    save({ visit, pages: next, filter })
  }
  const list = useList(pages.at(-1), active && !id)
  const exact = /^[a-f0-9]{8}(-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(lookup)
  const matches = list.data?.accounts.filter((row) =>
    [row.id, ...Object.values(row.members).map((member) => member.name)].some((value) =>
      value.toLowerCase().includes(lookup)
    )
  )
  const state = useStart(active && !id)
  const steps = useStepHistory()
  return (
    <div hidden={!active} className="max-w-6xl mx-auto wrap-anywhere">
      <ControlNotices activity={steps.activity} mode="Shared" visible={id} open={open} />
      {state.pending && (!active || id) && !state.commit.isPending && (
        <WorkspaceNotice>
          <Alert>
            Shared start unconfirmed · {state.pending.request.shared_account_id}
            <Button onClick={resume}>Review shared start</Button>
          </Alert>
        </WorkspaceNotice>
      )}
      {Object.values(steps.unconfirmed).map(
        (command) =>
          (!active || command.shared_account_id !== id) && (
            <WorkspaceNotice key={command.step_id}>
              <Alert>
                Replay step unconfirmed · {command.step_id} · Account {command.shared_account_id}
                <Button onClick={() => open(command.shared_account_id)}>Review Replay step</Button>
              </Alert>
            </WorkspaceNotice>
          )
      )}
      {active && id && (
        <>
          <Button variant="ghost" className="mb-4" onClick={back}>
            Back to {origin ?? "shared accounts"}
          </Button>
          <Account key={id} id={id} steps={steps} />
        </>
      )}
      <div hidden={!!id}>
        <h1 className="mb-6">Forward & Replay</h1>
        <div className="grid gap-8 grid-cols-2 items-start @max-[58rem]:grid-cols-1">
          <section className="grid gap-3 content-start text-sm min-w-0">
            <h2>Shared accounts</h2>
            <form
              className="flex items-end gap-2 flex-wrap"
              onSubmit={(e) => {
                e.preventDefault()
                if (exact) open(lookup)
              }}
            >
              <label className="grow">
                Shared account ID or name on this page
                <Input
                  required
                  autoComplete="off"
                  placeholder="Filter by name or enter the full ID"
                  value={reference}
                  onChange={(e) => set(pages, e.target.value)}
                />
              </label>
              <Button type="submit" variant="outline" disabled={!exact}>
                Open account
              </Button>
            </form>
            <Button
              className="justify-self-start"
              variant="ghost"
              onClick={() => document.getElementById("shared-start")?.focus()}
            >
              New simulation
            </Button>
            {list.error && <ReadFailure error={list.error} retry={() => list.refetch()} />}
            {list.isPending && <p role="status">Reading accounts…</p>}
            {list.data && !list.data.accounts.length && (
              <p>No shared accounts here. Choose two saved drafts to review a simulation.</p>
            )}
            {!!list.data?.accounts.length && !matches?.length && (
              <p>No match on this page. Open by full ID or try another page.</p>
            )}
            {matches?.map((row) => (
              <button
                key={row.id}
                className="bg-surface text-start grid gap-1 border rounded-panel p-4 hover:border-primary"
                id={"row-" + row.id}
                onClick={() => open(row.id)}
              >
                <strong>
                  {row.mode === "joint_shadow_forward" ? "Forward" : "Replay"} ·{" "}
                  {Object.values(row.members)
                    .map((m) => m.name + " r" + m.revision)
                    .join(" + ")}
                </strong>
                <span>{row.id}</span>
                <span>{new Date(row.start_ms).toISOString()}</span>
              </button>
            ))}
            <div className="flex gap-2">
              {pages.length > 0 && (
                <Button variant="outline" onClick={() => set(pages.slice(0, -1))}>
                  Previous page
                </Button>
              )}
              {list.data?.next_cursor && (
                <Button variant="outline" onClick={() => set([...pages, list.data.next_cursor!])}>
                  Next page
                </Button>
              )}
            </div>
          </section>
          <Start s={state} open={open} />
        </div>
      </div>
    </div>
  )
}
