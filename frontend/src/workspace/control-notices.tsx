import { utc } from "@/platform/format/time"
import { WorkspaceNotice } from "./shell"
import { Button } from "@/components/ui/button"
import { Alert } from "@/components/ui/alert"

export function ControlNotices({
  activity,
  mode,
  visible,
  open,
}: {
  activity: { records: Record<string, { request: string; at: string; result?: string }> }
  mode: string
  visible?: string
  open: (id: string) => void
}) {
  return Object.entries(activity.records).map(
    ([id, entry]) =>
      id !== visible && (
        <WorkspaceNotice key={id}>
          <Alert>
            {mode} · {id} · {entry.request} · {utc(entry.at)}
            <p>{entry.result ?? "Checking the result…"}</p>
            <Button onClick={() => open(id)}>Review {mode} control</Button>
          </Alert>
        </WorkspaceNotice>
      )
  )
}
