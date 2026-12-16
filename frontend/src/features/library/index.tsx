import { Collapsible, CollapsibleContent } from "@/components/ui/collapsible"
import { useLayoutEffect, useRef, useState } from "react"
import { WorkspaceNotice } from "@/workspace/shell"
import type { Target } from "@/domain/target"
import { Alert } from "@/components/ui/alert"
import { Button } from "@/components/ui/button"
import { Card } from "@/components/ui/card"
import { useSaved, useBookmark, type Saved } from "./state/use-library"
import { BookmarkSummary, BookmarkView } from "./ui/bookmark"

type Props = { active: boolean; zone: string; build: (p: Target) => void; resume: () => void }
function Pending({ resume }: { resume: () => void }) {
  return (
    <WorkspaceNotice>
      <Alert>
        Library has an unconfirmed save.{" "}
        <Button variant="outline" onClick={resume}>
          Review pending bookmark
        </Button>
      </Alert>
    </WorkspaceNotice>
  )
}
function Bookmark({
  record,
  resume,
  zone,
  build,
  active,
  showHidden,
}: Props & { record: Saved; showHidden: boolean }) {
  const state = useBookmark(record)
  const [opened, setOpened] = useState(false)
  const detail = useRef<HTMLDivElement>(null)
  if (!active)
    return state.pending || state.busy ? (
      <Pending
        resume={() => {
          setOpened(true)
          resume()
          requestAnimationFrame(() =>
            detail.current?.querySelector<HTMLButtonElement>("button[data-reconcile]")?.focus()
          )
        }}
      />
    ) : null
  if (!record.visible && !showHidden && !state.dirty && !opened) return null
  return (
    <Collapsible
      open={opened}
      onOpenChange={setOpened}
      ref={detail}
      className="border-t min-w-0 wrap-anywhere"
    >
      <BookmarkSummary
        record={record}
        dirty={state.dirty}
        pending={!!state.pending || state.busy}
      />
      <CollapsibleContent>
        <BookmarkView record={record} state={state} zone={zone} build={build} />
      </CollapsibleContent>
    </Collapsible>
  )
}
export default function Library({ active, zone, build, resume }: Props) {
  const [showHidden, setShowHidden] = useState(false)
  const saved = useSaved()
  const hidden = saved.data?.filter((s) => !s.visible).length ?? 0
  const title = useRef<HTMLHeadingElement>(null)
  useLayoutEffect(() => {
    if (active) title.current?.focus()
  }, [active])
  return (
    <div hidden={!active}>
      <h1 tabIndex={-1} ref={title}>
        Research library
      </h1>
      <p className="text-muted-foreground my-3">
        Revisit saved evidence and compare it with a new observation. Notes are private to this
        workspace.
      </p>
      {saved.error && <Alert>Refresh failed. Showing the last verified records.</Alert>}
      <div className="max-w-5xl mt-6">
        <Card className="p-5 min-w-0 gap-3">
          <div className="flex flex-wrap gap-2 items-center justify-between">
            <h2>Saved research · {saved.data?.filter((s) => s.visible).length}</h2>
            {hidden > 0 && (
              <Button
                variant="outline"
                aria-pressed={showHidden}
                onClick={() => setShowHidden(!showHidden)}
              >
                {showHidden ? "Hide archived" : "Show hidden"} · {hidden}
              </Button>
            )}
          </div>
          {!saved.data?.length && (
            <p>
              Open a trader in Discovery and review the wallet standing to save your first bookmark.
            </p>
          )}
          {saved.data?.map((record) => (
            <Bookmark
              key={record.family + record.address}
              {...{ active, record, zone, build, showHidden, resume }}
            />
          ))}
        </Card>
      </div>
    </div>
  )
}
