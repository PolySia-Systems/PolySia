import { useLayoutEffect, useRef, useState } from "react"
import type { Target } from "@/domain/target"
import { Alert } from "@/components/ui/alert"
import { Button } from "@/components/ui/button"
import { Card } from "@/components/ui/card"
import { useSaved, useBookmark, useDefaults, type Saved } from "./state/use-library"
import { BookmarkSummary, BookmarkView } from "./ui/bookmark"
import { Preferences } from "./ui/preferences"

type Props = { active: boolean; zone: string; build: (p: Target) => void }
function Bookmark({
  record,
  zone,
  build,
  active,
  showHidden,
}: Props & { record: Saved; showHidden: boolean }) {
  const state = useBookmark(record)
  const [opened, setOpened] = useState(false)
  if (!record.visible && !showHidden && !state.dirty && !opened) return null
  return (
    <details
      onToggle={(e) => setOpened(e.currentTarget.open)}
      className="border-t min-w-0 wrap-anywhere"
    >
      <BookmarkSummary
        record={record}
        dirty={state.dirty}
        pending={!!state.pending || state.busy}
      />
      {active && opened && <BookmarkView record={record} state={state} zone={zone} build={build} />}
    </details>
  )
}
export default function Library({ active, zone, build }: Props) {
  const [showHidden, setShowHidden] = useState(false)
  const saved = useSaved()
  const hidden = saved.data?.filter((s) => !s.visible).length ?? 0
  const defaults = useDefaults()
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
      <div className="grid grid-cols-[minmax(0,1.3fr)_minmax(21rem,1fr)] items-start gap-6 @max-[57rem]:grid-cols-1 mt-6">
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
              {...{ active, record, zone, build, showHidden }}
            />
          ))}
        </Card>
        {active && <Preferences state={defaults} />}
      </div>
    </div>
  )
}
