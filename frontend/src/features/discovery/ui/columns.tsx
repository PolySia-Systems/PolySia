import { ArrowUp, ArrowDown, Pin, PinOff, SlidersHorizontal, X } from "lucide-react"
import { Button } from "@/components/ui/button"
import { FieldSet } from "@/components/ui/field"
import { Alert } from "@/components/ui/alert"
import { ChoiceMenu } from "@/components/controls"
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
  observed,
  orderHeld,
  preset,
  questions,
  type Question,
  visible,
  size,
  type FieldId,
  type TableLayout,
} from "../model/columns"
import type { Columns } from "../state/use-columns"
import type { Board, Trader } from "../model/markets"
import { WalletReference } from "@/financial/identity"
import { walletSet } from "@/domain/wallet"

function QuestionMenu({ columns, boards }: { columns: Columns; boards: Board[] }) {
  const visible = (field: "study" | "automatic") =>
    boards.some((b) => b.discovery?.buyers.some((buyer) => buyer[field]))
  const options = {
    ...questions,
    ...((visible("automatic") || columns.question === "dated") && { dated: "Dated sample" }),
    ...((visible("study") || columns.question === "study") && { study: "Test simulation" }),
  }
  return (
    <ChoiceMenu<Question>
      label="Research view"
      onChange={columns.choose}
      value={columns.question}
      options={options as Record<Question, string>}
    />
  )
}
function coverage(board: Board, key: FieldId, c: Columns) {
  return board.rows.filter((r) => observed(board, r, key, c.results).value !== undefined).length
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
    auto: "Auto · " + size({ ...t, widths: {} }, id) + " px",
  }
  for (const n of [128, 160, 192, 224, 256, 320, 400, 480, size(t, id)]) options[n] = n + " px"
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
export function ColumnTools({ columns: c, board }: { columns: Columns; board: Board }) {
  const { staged: t, editor: e } = c
  const selected = visible(t)
  const held = !!e.pending || e.busy
  const inactive = (key: FieldId) => orderHeld(board, key, c.results, c.pair.compatible)
  const sortOptions: Record<string, string> = { none: "Original order" }
  for (const key of ids)
    if (t.sort === key || (coverage(board, key, c) && !inactive(key)))
      sortOptions[key] = fields[key][0] + (inactive(key) ? " · Inactive" : "")
  return (
    <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
      <QuestionMenu columns={c} boards={[board]} />
      <Sheet open={c.open} onOpenChange={(open) => (open ? c.customize() : c.close())}>
        <SheetTrigger render={<Button variant="outline" />}>
          <SlidersHorizontal />
          Customize
        </SheetTrigger>
        <SheetContent className="w-full max-w-[38rem]" showCloseButton={!held}>
          <SheetHeader>
            <SheetTitle>Research columns</SheetTitle>
            <SheetDescription>
              {selected.length} of {ids.length} selected · Counts cover the {board.rows.length}{" "}
              traders shown. The address stays anchored. Narrow tables move extra measures into
              trader details.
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
            {groups.map((label, i) => {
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
                            {fields[k][2]} · {coverage(board, k, c)}/{board.rows.length} available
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
                  <Button disabled={held || c.blocked || e.conflict} onClick={c.apply}>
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
      {c.applied.sort && (
        <p className="text-caption">
          {inactive(c.applied.sort) ? (
            <>
              {fields[c.applied.sort][0]} inactive · Original order. Need two comparable results for
              the same dates and terms.
            </>
          ) : (
            <>
              Displayed sample · {fields[c.applied.sort][0]} {c.applied.descending ? "↓" : "↑"} ·
              Missing last
            </>
          )}
        </p>
      )}
    </div>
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
  const order = visible(c.applied).filter((k) => k !== "wallet")
  return (
    <Collapsible>
      <CollapsibleTrigger>
        {subjects.length > 1 ? "Compare research measures" : "Research measures"} · {order.length}{" "}
        selected
      </CollapsibleTrigger>
      <CollapsibleContent>
        <QuestionMenu columns={c} boards={subjects.map((s) => s.board)} />
        <div className="grid divide-y text-caption">
          {order.length === 0 && <p>Identity only. Choose a view or add measures in Customize.</p>}
          {order.map((k) => {
            const values = subjects.map(({ board, row }) => ({
              row,
              reading: observed(board, row, k, c.results),
            }))
            const evidence = values.filter(({ reading }) => reading.value !== undefined)
            return (
              <div className="py-3 min-w-0 wrap-anywhere" key={k}>
                <strong className="text-sm">{fields[k][0]}</strong>
                <p className="text-muted-foreground">{fields[k][2]}</p>
                <div className="mt-2 grid grid-flow-col auto-cols-fr gap-3">
                  {values.map(({ row, reading }) => (
                    <div className="min-w-0" key={row.address}>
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
                          <span className="text-muted-foreground">{reading.unit}</span>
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
