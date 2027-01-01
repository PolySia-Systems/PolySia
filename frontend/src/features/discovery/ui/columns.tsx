import { useLayoutEffect, useRef, useState, type ReactNode } from "react"
import {
  TableProperties,
  LayoutGrid,
  Layers,
  ShieldCheck,
  Columns3,
  ArrowUp,
  ArrowDown,
  Pin,
  PinOff,
  X,
} from "lucide-react"
import { Button } from "@/components/ui/button"
import { FieldSet } from "@/components/ui/field"
import { Alert } from "@/components/ui/alert"
import { ChoiceMenu, Segments, toolbar as toolbarStyle } from "@/components/controls"
import {
  Sheet,
  SheetTitle,
  SheetContent,
  SheetHeader,
  SheetDescription,
  SheetTrigger,
} from "@/components/ui/sheet"
import { ObservationSeries } from "@/components/observation-series"
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible"
import {
  fields,
  groups,
  ids,
  observeRows,
  orderHeld,
  preset,
  questions,
  type Question,
  visible,
  type FieldId,
  type TableLayout,
} from "../model/columns"
import type { Columns } from "../state/use-columns"
import type { Board, Trader } from "../model/markets"
import { WalletReference } from "@/financial/identity"
import { walletSet } from "@/domain/wallet"

type ViewMode = {
  advanced: boolean
  change: (advanced: boolean) => void
}

function QuestionMenu({
  columns,
  boards,
  toolbar,
}: {
  columns: Columns
  boards: Board[]
  toolbar?: ViewMode
}) {
  const hasStudy = boards.some((b) => b.discovery?.buyers.some((buyer) => buyer.study))
  type View = Question
  const mainViews = {
    overview: questions.overview,
    copy: questions.copy,
    risk: questions.risk,
    all: questions.all,
  }
  // Keep Premier’s four primary views visible and expose additional research
  // presets through the same select used by the compact layout.
  const options = {
    ...mainViews,
    trader: questions.trader,
    personal: questions.personal,
    ...((hasStudy || columns.question === "study") && { study: "Test simulation" }),
  }
  const responsive = !!toolbar
  const value = toolbar && !toolbar.advanced ? "overview" : columns.question
  const primary =
    value === "personal" || value === "study" || value === "trader" ? undefined : value
  // Keep the focus owner mounted until a measured breakpoint changes.
  // A portalled menu belongs to its trigger, so resizing an open menu
  // also returns focus to the selected view.
  const probe = useRef<HTMLSpanElement>(null)
  const controls = useRef<HTMLDivElement>(null)
  const transfer = useRef(false)
  const [wide, setWide] = useState(true)
  useLayoutEffect(() => {
    const marker = probe.current
    if (!marker) return
    let previous = marker.getBoundingClientRect().width > 0
    setWide(previous)
    const measure = () => {
      const next = marker.getBoundingClientRect().width > 0
      if (next === previous) return
      const group = controls.current
      const popup = group?.querySelector('[aria-expanded="true"]')?.getAttribute("aria-controls")
      const active = document.activeElement
      transfer.current =
        !!group?.contains(active) || (!!popup && !!document.getElementById(popup)?.contains(active))
      previous = next
      setWide(next)
    }
    const observer = new ResizeObserver(measure)
    observer.observe(marker)
    return () => observer.disconnect()
  }, [responsive])
  useLayoutEffect(() => {
    if (!transfer.current) return
    transfer.current = false
    const frame = requestAnimationFrame(() => {
      const group = controls.current
      const active = document.activeElement
      if (active !== document.body && !group?.contains(active)) return
      group?.querySelector<HTMLElement>('[aria-pressed="true"], [role=combobox]')?.focus()
    })
    return () => cancelAnimationFrame(frame)
  }, [wide])
  // Overview is a projection. Never overwrite the user's saved order when
  // returning to it, and keep the last research view available in Advanced.
  function choose(view: View) {
    columns.choose(view)
    if (view !== "overview") toolbar?.change(true)
  }
  return (
    <div className="contents" ref={controls}>
      {toolbar && (
        <span
          ref={probe}
          aria-hidden
          className="absolute pointer-events-none size-0 @min-[71rem]:w-px"
        />
      )}
      {toolbar && wide ? (
        <>
          <Segments<keyof typeof mainViews>
            label="Research view"
            className="bg-transparent p-0 gap-x-3 @min-[80rem]:gap-x-5 flex-nowrap max-w-none shrink-0"
            icons={{
              overview: <LayoutGrid aria-hidden />,
              all: <TableProperties aria-hidden />,
              copy: <Layers aria-hidden />,
              risk: <ShieldCheck aria-hidden />,
            }}
            itemClassName="text-caption! gap-1.5 px-0 text-muted-foreground rounded-none border-b-2 border-transparent data-pressed:border-primary data-pressed:text-primary data-pressed:bg-transparent data-pressed:shadow-none! hover:text-primary [&_svg]:size-[.9375rem]"
            options={mainViews}
            value={primary}
            onChange={choose}
          />
          {toolbar.advanced && (
            <ChoiceMenu<View | "">
              label="More views"
              value={primary ? "" : value}
              placeholder="More"
              className="shrink-0 text-xs border-0 shadow-none bg-transparent px-1"
              options={{ ...options, "": "More" } as Record<View | "", string>}
              hideOption={(view) => !view || Object.hasOwn(mainViews, view)}
              onChange={(view) => {
                if (view) choose(view)
              }}
            />
          )}
        </>
      ) : (
        <ChoiceMenu<View>
          className={
            toolbar ? toolbarStyle.field + " @max-[36rem]:[&>svg:first-child]:hidden" : undefined
          }
          icon={
            toolbar ? (
              <>
                <TableProperties />
                <span className="@max-[57rem]:hidden text-muted-foreground">View</span>
              </>
            ) : undefined
          }
          label="Research view"
          onChange={choose}
          value={value}
          options={options as Record<View, string>}
        />
      )}
    </div>
  )
}
function EditField({ id, index, columns }: { id: FieldId; index: number; columns: Columns }) {
  const { staged: t, change } = columns
  const selected = visible(t)
  const name = fields[id][0]
  const pinned = t.pinned === id
  function move(offset: number) {
    const order = [...t.order]
    const before = order.indexOf(id),
      after = order.indexOf(selected[index + offset])
    ;[order[before], order[after]] = [order[after], order[before]]
    change({ ...t, order })
  }
  const width = String(t.widths[id] ?? "auto")
  const options: Record<string, string> = {
    auto: "Auto",
  }
  for (const n of [128, 160, 192, 224, 256, 320, 400, 480, t.widths[id]])
    if (n) options[n] = n + " px"
  return (
    <div className="flex flex-wrap items-center justify-between gap-x-2 py-2">
      <div className="min-w-0">
        <strong>
          {index + 1}. {name}
        </strong>
        <p className="text-caption text-muted-foreground">{fields[id][2]}</p>
      </div>
      <div className="flex flex-wrap items-center gap-1">
        <ChoiceMenu
          label={name + " width"}
          options={options}
          value={width}
          onChange={(v) => {
            const widths = { ...t.widths }
            if (v === "auto") delete widths[id]
            else widths[id] = Number(v)
            change({ ...t, widths })
          }}
        />
        <Button
          variant="ghost"
          size="icon"
          aria-label={"Move " + name + " earlier"}
          disabled={!index || id === "wallet" || selected[index - 1] === "wallet"}
          onClick={() => move(-1)}
        >
          <ArrowUp />
        </Button>
        <Button
          variant="ghost"
          size="icon"
          aria-label={"Move " + name + " later"}
          disabled={
            index === selected.length - 1 || id === "wallet" || selected[index + 1] === "wallet"
          }
          onClick={() => move(1)}
        >
          <ArrowDown />
        </Button>
        {id !== "wallet" && (
          <Button
            variant={pinned ? "secondary" : "ghost"}
            size="icon"
            aria-label={(pinned ? "Unpin " : "Pin ") + name}
            aria-pressed={pinned}
            onClick={() => change({ ...t, pinned: pinned ? null : id })}
          >
            {pinned ? <PinOff /> : <Pin />}
          </Button>
        )}
        <Button
          variant="ghost"
          size="icon"
          aria-label={"Hide " + name}
          onClick={() =>
            change({ ...t, pinned: pinned ? null : t.pinned, hidden: [...t.hidden, id] })
          }
        >
          <X />
        </Button>
      </div>
    </div>
  )
}
function description(layout: TableLayout) {
  return (
    visible(layout)
      .map((k) => fields[k][0])
      .join(", ") || "Identity only"
  )
}
export function ColumnTools({
  columns: c,
  board,
  count,
  mode,
  children,
  after,
}: {
  children: ReactNode
  after: ReactNode
  columns: Columns
  board: Board
  count: number
  mode: ViewMode
}) {
  const { staged: t, editor: e } = c
  const selected = visible(t)
  const held = !!e.pending || e.busy
  const inactive = (key: FieldId) => orderHeld(board, key, c.results, c.pair.compatible)
  const read = observeRows(board, c.results)
  const coverage = (key: FieldId) =>
    board.rows.filter((r) => read(r, key).value !== undefined).length
  const sortOptions: Record<string, string> = { none: "Original order" }
  if (c.open)
    for (const key of ids)
      if (t.sort === key || (coverage(key) && !inactive(key)))
        sortOptions[key] = fields[key][0] + (inactive(key) ? " · Inactive" : "")
  return (
    <>
      <div id="views">
        <QuestionMenu toolbar={mode} columns={c} boards={[board]} />
      </div>
      <div id="tools">
        {children}
        <Sheet
          open={c.open}
          onOpenChange={(open) => {
            if (open) c.customize(c.applied)
            else c.close()
          }}
        >
          <SheetTrigger
            render={
              <Button
                variant="ghost"
                data-act="columns"
                title="Customize columns"
                aria-label="Columns"
                className={
                  toolbarStyle.field +
                  " before:border before:border-divider before:bg-surface @min-[57rem]:px-3 @max-[57rem]:px-0 @max-[57rem]:size-target"
                }
              />
            }
          >
            <Columns3 aria-hidden className="text-muted-foreground" />
            <span className="@max-[57rem]:sr-only">Columns</span>
          </SheetTrigger>
          <SheetContent className="w-full max-w-[38rem]" showCloseButton={!held}>
            <SheetHeader>
              <SheetTitle>Research columns</SheetTitle>
              <SheetDescription>
                {selected.length} of {ids.length} selected · Counts cover all {board.rows.length}{" "}
                traders on this page. {count} visible. The address stays anchored. When space is
                limited, only the selected metric fits beside each trader.
              </SheetDescription>
            </SheetHeader>
            <FieldSet disabled={held} className="grid gap-3 min-w-0">
              <div className="flex flex-wrap items-center gap-2">
                <ChoiceMenu
                  label="Sort displayed traders"
                  prefix="Order · "
                  options={sortOptions}
                  value={t.sort ?? "none"}
                  onChange={(v) => c.change({ ...t, sort: v === "none" ? null : (v as FieldId) })}
                />
                {t.sort && inactive(t.sort) && (
                  <p>Original order · Need two comparable results for the same dates and terms.</p>
                )}
                {t.sort && !inactive(t.sort) && (
                  <Button
                    variant="outline"
                    onClick={() => c.change({ ...t, descending: !t.descending })}
                  >
                    {t.descending ? "Descending" : "Ascending"}
                  </Button>
                )}
                <Button variant="ghost" onClick={() => c.change(preset("personal"))}>
                  Reset columns
                </Button>
              </div>
              <div className="divide-y border-y">
                {selected.map((id, i) => (
                  <EditField key={id} id={id} index={i} columns={c} />
                ))}
              </div>
              {c.open &&
                groups.map((label, i) => {
                  const available = ids.filter((k) => fields[k][1] === i && t.hidden.includes(k))
                  return (
                    available.length > 0 && (
                      <div key={label}>
                        <h3>{label}</h3>
                        {available.map((k) => (
                          <div
                            key={k}
                            className="flex flex-wrap items-center justify-between gap-x-3 py-1"
                          >
                            <div className="min-w-0 flex-1">
                              <span>{fields[k][0]}</span>
                              <p className="text-muted-foreground text-caption">
                                {fields[k][2]} · {coverage(k)}/{board.rows.length} available
                              </p>
                            </div>
                            <Button
                              variant="outline"
                              aria-label={"Show " + fields[k][0]}
                              onClick={() =>
                                c.change({
                                  ...t,
                                  order: [...selected, k, ...t.hidden.filter((x) => x !== k)],
                                  hidden: t.hidden.filter((x) => x !== k),
                                })
                              }
                            >
                              Show
                            </Button>
                          </div>
                        ))}
                      </div>
                    )
                  )
                })}
            </FieldSet>
            <div className="sticky bottom-0 border-t bg-popover py-2 grid gap-2">
              {c.blocked && (
                <Alert>
                  Verify the workspace before saving.
                  <Button onClick={c.refresh}>Check settings</Button>
                </Alert>
              )}
              {e.error && <Alert>{e.error.message}</Alert>}
              {e.message && <p role="status">{e.message}</p>}
              {e.conflict && !held && (
                <Alert>
                  Saved layout changed. {description(c.personal)}
                  <Button onClick={() => e.rebase(true)}>Keep my edit</Button>
                  <Button onClick={c.close}>Use saved layout</Button>
                </Alert>
              )}
              <div className="flex flex-wrap gap-2">
                {e.pending ? (
                  <>
                    <Button disabled={e.busy} onClick={e.check}>
                      Check saved layout
                    </Button>
                    {e.pending.retry && (
                      <Button variant="outline" disabled={e.busy || c.blocked} onClick={e.retry}>
                        Retry identical layout
                      </Button>
                    )}
                  </>
                ) : (
                  <>
                    <Button
                      disabled={held || c.blocked || e.conflict}
                      onClick={() => {
                        mode.change(true)
                        return c.apply()
                      }}
                    >
                      {e.busy ? "Saving…" : !e.changed && e.message ? "Done" : "Apply layout"}
                    </Button>
                    <Button variant="outline" disabled={held} onClick={c.close}>
                      Cancel
                    </Button>
                  </>
                )}
              </div>
            </div>
          </SheetContent>
        </Sheet>
        {after}
      </div>
    </>
  )
}

type Subject = { row: Trader; board: Board }
export function ColumnEvidence({
  columns: c,
  subjects,
}: {
  columns: Columns
  subjects: Subject[]
}) {
  if (!subjects.length) return null
  const ids = walletSet(subjects.map((p) => p.row.address))
  const readings = subjects.map(({ board }) => observeRows(board, c.results))
  const order = visible(c.applied).filter((k) => k !== "wallet")
  return (
    <Collapsible>
      <CollapsibleTrigger>
        {subjects.length > 1 ? "Compare research measures" : "Research measures"} · {order.length}{" "}
        selected
      </CollapsibleTrigger>
      <CollapsibleContent>
        {!c.overview && <QuestionMenu columns={c} boards={subjects.map((s) => s.board)} />}
        <div className="grid divide-y text-caption">
          {order.length === 0 && <p>Identity only. Choose a view or add measures in Columns.</p>}
          {order.map((k) => {
            const values = subjects.map(({ row }, index) => ({
              row,
              reading: readings[index](row, k),
            }))
            const evidence = values.filter(({ reading }) => reading.value !== undefined)
            return (
              <div className="py-3 min-w-0 wrap-anywhere" key={k}>
                <strong className="text-sm">{fields[k][0]}</strong>
                <p className="text-muted-foreground">{fields[k][2]}</p>
                <div className="mt-2 grid grid-flow-col auto-cols-fr gap-3">
                  {values.map(({ row, reading }) => (
                    <div className="min-w-0" key={row.address}>
                      {row.name && <span className="block font-medium">{row.name}</span>}
                      <WalletReference address={row.address} wallets={ids} abbreviate />
                      {reading.value === undefined ? (
                        <>
                          <p className="text-sm font-medium mt-1">Unavailable</p>
                          <p className="text-muted-foreground">{reading.detail}</p>
                          <ObservationSeries rows={reading.series} />
                        </>
                      ) : (
                        <p className="mt-1">
                          <strong className="text-lg tabular-nums">{reading.value}</strong>{" "}
                          <span className="text-muted-foreground">
                            {reading.unit}
                            {reading.replayDays && " · " + reading.replayDays + "D"}
                          </span>
                        </p>
                      )}
                    </div>
                  ))}
                </div>
                {evidence.length > 0 && (
                  <Collapsible>
                    <CollapsibleTrigger className="text-primary">
                      Evidence <span className="sr-only">for {fields[k][0]}</span>
                    </CollapsibleTrigger>
                    <CollapsibleContent className="grid gap-3">
                      {evidence.map(({ row, reading }) => (
                        <div key={row.address} className="border-s-2 ps-3">
                          <WalletReference address={row.address} wallets={ids} />
                          <p className="mt-1">{reading.detail}</p>
                          <ObservationSeries rows={reading.series} />
                        </div>
                      ))}
                    </CollapsibleContent>
                  </Collapsible>
                )}
              </div>
            )
          })}
        </div>
      </CollapsibleContent>
    </Collapsible>
  )
}
