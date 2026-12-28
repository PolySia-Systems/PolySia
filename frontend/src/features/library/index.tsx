import type { VisitLink } from "@/workspace/navigation"
import { Collapsible, CollapsibleContent } from "@/components/ui/collapsible"
import { useLayoutEffect, useRef, useState } from "react"
import { PageHeading, PageTools, matchesList } from "@/workspace/page-tools"
import { Bookmark as BookmarkIcon } from "lucide-react"
import { WorkspaceNotice } from "@/workspace/shell"
import type { Target } from "@/domain/target"
import { Alert } from "@/components/ui/alert"
import { Button } from "@/components/ui/button"
import { Card } from "@/components/ui/card"
import { useSaved, useBookmark, useFilterText, type Saved } from "./state/use-library"
import { walletSet, type WalletSet } from "@/domain/wallet"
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
  identities,
  match,
}: Props & { match: boolean; record: Saved; showHidden: boolean; identities: WalletSet }) {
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
  if (
    (!match || (!record.visible && !showHidden)) &&
    !state.dirty &&
    !state.busy &&
    !state.pending &&
    !opened
  )
    return null
  return (
    <Collapsible
      open={opened}
      onOpenChange={setOpened}
      ref={detail}
      className="border-t min-w-0 wrap-anywhere data-open:bg-surface"
    >
      <BookmarkSummary
        record={record}
        identities={identities}
        conflict={!!state.conflict}
        dirty={state.dirty}
        pending={!!state.pending || state.busy}
      />
      <CollapsibleContent>
        <BookmarkView record={record} state={state} zone={zone} build={build} />
      </CollapsibleContent>
    </Collapsible>
  )
}
export default function Library({
  active,
  zone,
  build,
  resume,
  discovery,
}: Props & { discovery: VisitLink }) {
  const [showHidden, setShowHidden] = useState(false)
  const focusSearch = useRef<() => void>(null)
  const [query, change] = useState("")
  const filterText = useFilterText()
  const saved = useSaved()
  const matches = (row: Saved) => matchesList(query, row.address, row.name, row.label, row.note)
  const shown = saved.data?.filter((row) => (row.visible || showHidden) && matches(row)).length ?? 0
  const identities = walletSet(saved.data?.map((row) => row.address) ?? [])
  const hidden = saved.data?.filter((s) => !s.visible).length ?? 0
  const title = useRef<HTMLHeadingElement>(null)
  useLayoutEffect(() => {
    if (active) title.current?.focus()
  }, [active])
  return (
    <div hidden={!active}>
      {active && (
        <PageTools
          focusSearch={focusSearch}
          heading={
            <PageHeading headingRef={title} title="Research library" count={saved.data && shown} />
          }
          label="Filter saved research"
          placeholder="Filter by name, address or note…"
          query={query}
          text={filterText}
          change={change}
          matches={shown}
        />
      )}
      <p className="text-sm text-muted-foreground mt-2 mb-4">
        Compare saved evidence with a fresh observation. Notes stay private to this workspace.
      </p>
      {saved.error && <Alert>Refresh failed. Showing the last verified records.</Alert>}
      <Card className="@container gap-0 [--library-columns:minmax(0,1fr)_22.5rem_6rem_8.25rem_8rem]">
        <div className="flex flex-wrap gap-2 items-center justify-between px-4 py-3 min-h-14">
          <h2 className="text-base">
            Saved research ·{" "}
            {saved.data?.filter((s) => s.visible).length ??
              (saved.error ? "Unavailable" : "Checking")}
          </h2>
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
        {saved.data?.length === 0 && !saved.error && (
          <div className="flex flex-col items-center text-center gap-3 py-12 px-4">
            <BookmarkIcon aria-hidden className="size-7 text-primary" />
            <p className="max-w-sm text-pretty text-sm text-muted-foreground">
              Choose a trader in Discovery and review the wallet standing to save your first
              bookmark.
            </p>
            <a {...discovery}>Open Discovery</a>
          </div>
        )}
        {!!saved.data?.length && query.trim() && shown === 0 && (
          <div className="flex flex-wrap gap-3 items-center border-t p-4">
            <span>No matches in saved research. Open records stay available.</span>
            <Button
              variant="outline"
              onClick={() => {
                change("")
                focusSearch.current?.()
              }}
            >
              Show all records
            </Button>
          </div>
        )}
        {shown > 0 && (
          <div
            aria-hidden
            className="hidden @min-[60rem]:grid grid-cols-(--library-columns) gap-3 ps-4 pe-10 border-t bg-surface py-2.5 text-compact font-medium text-muted-foreground"
          >
            <span>Wallet</span>
            <span>Address</span>
            <span>Family</span>
            <span>Revision</span>
            <span className="text-end">First PnL rank</span>
          </div>
        )}
        {saved.data?.map((record) => (
          <Bookmark
            key={record.family + record.address}
            match={matches(record)}
            {...{ active, record, zone, build, showHidden, resume, identities }}
          />
        ))}
      </Card>
    </div>
  )
}
