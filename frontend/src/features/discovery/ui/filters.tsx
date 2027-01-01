import { useState } from "react"
import { SlidersHorizontal, Star, X } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Label } from "@/components/ui/label"
import { Input } from "@/components/ui/input"
import {
  Sheet,
  SheetContent,
  SheetHeader,
  SheetTitle,
  SheetDescription,
  SheetTrigger,
} from "@/components/ui/sheet"
import { ChoiceMenu, toolbar } from "@/components/controls"
import {
  invalidLimit,
  limits,
  pageFilters,
  unrestricted,
  type Limit,
  type PageFilter,
} from "../model/columns"

const keys = Object.keys(limits) as Limit[]

type FilterProps = {
  filter: PageFilter
  change: (next: PageFilter) => void
}

function restrictions(filter: PageFilter) {
  const values: { key: string; label: string; remove: PageFilter }[] = []
  if (filter.starred)
    values.push({ key: "stars", label: "Starred", remove: { ...filter, starred: false } })
  if (filter.kind !== "all")
    values.push({
      key: "kind",
      label: pageFilters[filter.kind],
      remove: { ...filter, kind: "all" },
    })
  for (const key of keys) {
    const bound = filter.bounds[key]
    if (!bound) continue
    const bounds = { ...filter.bounds }
    delete bounds[key]
    values.push({ key, label: limits[key] + " " + bound, remove: { ...filter, bounds } })
  }
  return values
}

export function AppliedFilters({ filter, change }: FilterProps) {
  const active = restrictions(filter)
  // A single star filter is reversible in the same header slot.
  if (!active.length || (filter.starred && active.length === 1)) return null
  function remove(next: PageFilter) {
    change(next)
    // The activated control is leaving the DOM. Keep the keyboard in this toolbar.
    document.getElementById("trader-filters")?.focus()
  }
  return (
    <div
      role="group"
      aria-label="Active filters on this page"
      className="mb-1 flex flex-wrap items-center gap-x-1.5 @max-[22rem]:gap-x-1"
    >
      {active.map(({ key, label, remove: next }) => (
        <Button
          key={key}
          variant="ghost"
          className={
            toolbar.field +
            " before:bg-picked before:border before:border-primary/20 text-xs text-primary hover:text-primary"
          }
          aria-label={"Remove filter · " + label}
          onClick={() => remove(next)}
        >
          {key === "stars" && <Star aria-hidden className="size-3.5 fill-current" />}
          {label}
          <X aria-hidden className="size-3.5" />
        </Button>
      ))}
      {active.length > 1 && (
        <Button
          variant="ghost"
          className="text-xs px-2 text-muted-foreground"
          aria-label="Clear all filters"
          onClick={() => remove(unrestricted)}
        >
          Clear all
        </Button>
      )}
    </div>
  )
}

export function TraderFilters({
  filter,
  change,
  count,
}: FilterProps & {
  count: (draft: PageFilter) => number
}) {
  const [open, setOpen] = useState(false)
  const [draft, setDraft] = useState(filter)
  const invalid = keys.filter((key) => invalidLimit(key, draft.bounds[key] ?? ""))
  const matches = open && !invalid.length ? count(draft) : undefined
  const active = restrictions(filter)
  function apply() {
    if (invalid.length) return
    change(draft)
    setOpen(false)
  }
  return (
    <Sheet
      open={open}
      onOpenChange={(next) => {
        if (next) setDraft(filter)
        setOpen(next)
      }}
    >
      <SheetTrigger
        render={
          <Button
            aria-label={
              filter.starred && active.length === 1
                ? "Filters · Starred"
                : active.length
                  ? "Filters · " + active.length + " active on this page"
                  : "Filters"
            }
            id="trader-filters"
            title={active.map(({ label }) => label).join(" · ") || "Filter this page"}
            variant="ghost"
            className={
              toolbar.field +
              " before:border before:border-divider before:bg-surface @min-[57rem]:px-3 @max-[25rem]:px-0 @max-[25rem]:w-target @max-[25rem]:before:border-0 @max-[25rem]:before:bg-transparent " +
              (active.length ? "text-primary before:bg-picked" : "")
            }
          />
        }
      >
        <SlidersHorizontal className="text-muted-foreground @min-[25rem]:@max-[36rem]:hidden" />{" "}
        <span className="@max-[25rem]:sr-only">
          {filter.starred && active.length === 1
            ? "Starred"
            : "Filters" + (active.length ? " · " + active.length : "")}
        </span>
      </SheetTrigger>
      <SheetContent className="w-full max-w-[28rem] gap-5">
        <SheetHeader>
          <SheetTitle>Filter traders</SheetTitle>
          <SheetDescription>Buyer research · This page only</SheetDescription>
        </SheetHeader>
        <Button
          className="justify-start"
          variant={draft.starred ? "secondary" : "outline"}
          aria-pressed={draft.starred}
          onClick={() => setDraft({ ...draft, starred: !draft.starred })}
        >
          <Star className={draft.starred ? "fill-current text-primary" : ""} /> Starred
        </Button>
        <div className="grid gap-2">
          <span className="text-caption font-medium">Simulated copy</span>
          <ChoiceMenu
            label="Copy result"
            className="w-full"
            options={pageFilters}
            value={draft.kind}
            onChange={(kind) => setDraft({ ...draft, kind })}
          />
        </div>
        <div className="grid grid-cols-2 gap-4 @max-[18rem]:grid-cols-1">
          {keys.map((key) => {
            const id = "limit-" + key
            const error = invalid.includes(key)
            const hint =
              key === "markets" ? "Whole number" : key === "profit_gap" ? "Any number" : "0 – 100"
            return (
              <div key={key} className="grid content-start gap-2">
                <Label htmlFor={id} className="text-caption">
                  {limits[key]}
                </Label>
                <Input
                  id={id}
                  name={key}
                  inputMode={
                    key === "markets" ? "numeric" : key === "profit_gap" ? "text" : "decimal"
                  }
                  autoComplete="off"
                  placeholder={hint}
                  maxLength={24}
                  aria-invalid={error}
                  aria-describedby={error ? id + "-hint" : undefined}
                  value={draft.bounds[key] ?? ""}
                  onKeyDown={(e) => {
                    if (e.key === "Enter" && !e.nativeEvent.isComposing) apply()
                  }}
                  onChange={(e) =>
                    setDraft({
                      ...draft,
                      bounds: { ...draft.bounds, [key]: e.target.value.replace(",", ".") },
                    })
                  }
                />
                {error && (
                  <span id={id + "-hint"} className="text-caption text-destructive">
                    {hint}
                  </span>
                )}
              </div>
            )
          })}
        </div>
        <p className="text-caption text-muted-foreground">
          Limits use unrounded values, including the boundary. Missing measures are excluded only
          when required.
        </p>
        <div className="flex items-center gap-2 border-t pt-4">
          <Button variant="ghost" onClick={() => setDraft(unrestricted)}>
            Reset
          </Button>
          <Button className="flex-1" disabled={invalid.length > 0} onClick={apply}>
            <span aria-live="polite">
              {matches === undefined
                ? "Check limits"
                : "Show " + matches + (matches === 1 ? " trader" : " traders")}
            </span>
          </Button>
        </div>
      </SheetContent>
    </Sheet>
  )
}
