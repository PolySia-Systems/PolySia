import type { VisitLink } from "@/workspace/navigation"
import { Collapsible, CollapsibleContent } from "@/components/ui/collapsible"
import { useLayoutEffect, useRef, useState } from "react"
import { PageHeading, ListHeader, matchesList } from "@/workspace/page-tools"
import {
  Bookmark as BookmarkIcon,
  ArrowUpRight,
  EyeOff,
  NotebookPen,
  Library as LibraryIcon,
} from "lucide-react"
import { WorkspaceNotice } from "@/workspace/shell"
import type { Target } from "@/domain/target"
import { Alert } from "@/components/ui/alert"
import { Button } from "@/components/ui/button"
import { buttonVariants } from "@/components/ui/button"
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
  focusFilter,
}: Props & {
  match: boolean
  record: Saved
  showHidden: boolean
  identities: WalletSet
  focusFilter: () => void
}) {
  const state = useBookmark(record)
  const [opened, setOpened] = useState(false)
  const detail = useRef<HTMLDivElement>(null)
  const summaryId = "saved-" + record.family + "-" + record.address
  const editingNote = useRef(false)
  function focusNote() {
    const target = detail.current?.querySelector<HTMLTextAreaElement>("textarea")
    if (target && !target.disabled) target.focus()
    else detail.current?.querySelector<HTMLButtonElement>("[data-reconcile]")?.focus()
  }
  useLayoutEffect(() => {
    if (opened && editingNote.current) focusNote()
    editingNote.current = false
  }, [opened])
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
  const keepSummary =
    (match && (record.visible || showHidden)) || state.dirty || state.busy || state.pending
  if (!keepSummary && !opened) return null
  return (
    <Collapsible
      open={opened}
      onOpenChange={setOpened}
      ref={detail}
      className="border-t min-w-0 wrap-anywhere data-open:bg-surface"
    >
      <div className="grid items-center grid-cols-[minmax(0,1fr)_auto] gap-x-2 @max-[33rem]:grid-cols-1">
        <BookmarkSummary
          id={summaryId}
          record={record}
          identities={identities}
          conflict={!!state.conflict}
          dirty={state.dirty}
          pending={!!state.pending || state.busy}
        />
        <Button
          variant="ghost"
          className="justify-self-start text-primary px-2 @min-[33rem]:w-26 @max-[33rem]:ms-1"
          aria-describedby={summaryId}
          onClick={() => {
            if (opened) focusNote()
            else {
              editingNote.current = true
              setOpened(true)
            }
          }}
          disabled={!!state.pending || state.busy || state.discard}
        >
          <NotebookPen aria-hidden />
          {record.note || state.input.note ? "Edit note" : "Add note"}
        </Button>
      </div>
      <CollapsibleContent className="border-s-2 border-primary pt-3">
        <BookmarkView record={record} state={state} zone={zone} build={build} />
        <Button
          variant="ghost"
          className="ms-2 mb-2 text-primary"
          onClick={() => {
            setOpened(false)
            if (keepSummary) document.getElementById(summaryId)?.focus()
            else focusFilter()
          }}
        >
          Back to saved research
        </Button>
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
  watch,
}: Props & { discovery: VisitLink; watch: () => void }) {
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
        <ListHeader
          focusSearch={focusSearch}
          end={
            <>
              <Button variant="ghost" onClick={watch}>
                Open watchlist
              </Button>
              {saved.data?.length ? (
                <a {...discovery}>
                  Open Discovery <ArrowUpRight aria-hidden />
                </a>
              ) : undefined}
            </>
          }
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
      {saved.error && (
        <div className="flex flex-wrap items-center gap-2 mb-4">
          <Alert className="mb-0 flex-1">
            {saved.data
              ? "Refresh failed. Showing the last verified records."
              : "Saved research unavailable."}
          </Alert>
          <Button
            variant="outline"
            disabled={saved.isFetching}
            onClick={() => saved.refetch({ cancelRefetch: false })}
          >
            Retry library
          </Button>
        </div>
      )}
      <section className="@container border-b text-sm [--library-columns:minmax(0,2.4fr)_minmax(0,.92fr)_minmax(0,.8fr)_minmax(0,1fr)_minmax(0,1.05fr)]">
        <div className="flex flex-wrap gap-x-5 gap-y-1 items-center min-h-12">
          <h2 className="flex items-center gap-2 text-sm text-primary border-b-2 border-primary min-h-12 tabular-nums">
            <LibraryIcon aria-hidden className="size-4" />
            Saved research ·{" "}
            {saved.data?.filter((s) => s.visible).length ??
              (saved.error ? "Unavailable" : "Checking")}
          </h2>
          <p className="text-caption text-muted-foreground me-auto py-1">
            First saved figures · Open a wallet to compare its standing or assess it in Builder.
          </p>
          {hidden > 0 && (
            <Button
              variant="outline"
              aria-pressed={showHidden}
              onClick={() => setShowHidden(!showHidden)}
            >
              <EyeOff aria-hidden /> {showHidden ? "Hide archived" : "Show hidden"} · {hidden}
            </Button>
          )}
        </div>
        {saved.data?.length === 0 && !saved.error && (
          <div className="flex flex-col items-center text-center gap-3 py-12 px-4">
            <BookmarkIcon
              aria-hidden
              className="size-9 p-2 rounded-control bg-picked text-primary"
            />
            <h3 className="text-base">No bookmarks yet</h3>
            <p className="max-w-sm text-pretty text-sm text-muted-foreground">
              Choose a trader in Discovery and review the wallet standing to save your first
              bookmark.
            </p>
            <a {...discovery} className={buttonVariants()}>
              Open Discovery <ArrowUpRight aria-hidden />
            </a>
          </div>
        )}
        {!!hidden && !showHidden && !query.trim() && saved.data?.length === hidden && (
          <p className="border-t py-6 text-muted-foreground text-center">
            All bookmarks are hidden. Use Show hidden to review them.
          </p>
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
            className="hidden @min-[48rem]:grid grid-cols-(--library-columns) gap-3 ps-4 pe-[9.5rem] border-t bg-surface py-2.5 text-compact font-medium text-muted-foreground"
          >
            <span>Trader &amp; wallet</span>
            <span>Market &amp; scope</span>
            <span className="text-end">PnL rank</span>
            <span className="text-end">Saved PnL</span>
            <span className="text-end">Volume</span>
          </div>
        )}
        {saved.data?.map((record) => (
          <Bookmark
            key={record.family + record.address}
            match={matches(record)}
            focusFilter={() => focusSearch.current?.()}
            {...{ active, record, zone, build, showHidden, resume, identities }}
          />
        ))}
      </section>
    </div>
  )
}
