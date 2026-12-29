import { useRef } from "react"
import { Button } from "@/components/ui/button"
import { Collapsible, CollapsibleTrigger, CollapsibleContent } from "@/components/ui/collapsible"
import { formatDecimal } from "@/financial/decimal"
import { Field, FieldSet, FieldLegend, focusIssue, InputField } from "@/components/ui/field"
import { ArrowRight, Monitor, NotebookPen, Clock } from "lucide-react"
import { Table, TableBody, TableCell, TableHead, TableRow } from "@/components/ui/table"
import { Card } from "@/components/ui/card"
import { ChoiceMenu, Segments } from "@/components/controls"
import { moneyGuidance } from "@/domain/amounts"
import { policies } from "@/domain/strategy"
import type { useDefaults } from "../state/use-settings"
import { EditActions } from "@/components/edit-actions"
import {
  periods,
  refreshRates,
  editable,
  modes,
  spacingOptions,
  initialPreferences as baseline,
} from "@/domain/preferences"
type Key = (typeof editable)[number]
const fields: Record<Key, string> = {
  operations_refresh: '[aria-label="Operations refresh"]',
  entry_usd: "#default-entry",
  budget_usd: "#default-budget",
  time_zone: "#zone",
  period: '[aria-label="Default period"]',
  policy: '[aria-label="Default holding policy"]',
  appearance: '[aria-label="Default appearance"]',
  table_spacing: '[aria-label="Table spacing"] [aria-pressed=true]',
}
export function focusSetting(form: HTMLElement, key: Key) {
  form.querySelector<HTMLElement>(fields[key])?.focus()
}

export function limits(key: Key) {
  switch (key) {
    case "budget_usd":
    case "entry_usd":
      return moneyGuidance + " Entry including costs must fit the budget."
    case "time_zone":
      return "Use an IANA zone available on this device and server, such as UTC."
    case "operations_refresh":
      return Object.values(refreshRates).join(" or ")
    case "appearance":
      return Object.values(modes).join(", ")
    case "policy":
      return Object.values(policies).join(", ")
    case "period":
      return Object.values(periods).join(", ")
    case "table_spacing":
      return Object.values(spacingOptions).join(", ")
  }
}

export function Preferences({ state: s }: { state: ReturnType<typeof useDefaults> }) {
  const p = s.input,
    period = p.period
  const saved = s.current
  const resetLabels = {
    operations_refresh: "Operations refresh · " + refreshRates[baseline.operations_refresh],
    period: "Period · " + periods[baseline.period],
    table_spacing: "Table spacing · " + spacingOptions[baseline.table_spacing],
    appearance: "Appearance · " + modes[baseline.appearance],
    time_zone: "Time zone · " + baseline.time_zone,
    budget_usd: "Budget · " + baseline.budget_usd + " USD",
    entry_usd: "Entry · " + baseline.entry_usd + " USD",
    policy: "Exit · " + policies[baseline.policy],
  }
  const disabled = s.busy || !!s.pending || s.discard

  const labels = {
    operations_refresh: "Operations refresh",
    entry_usd: "Per entry · USD",
    budget_usd: "Budget · USD",
    policy: "Exit",
    time_zone: "Time zone",
    period: "Default period",
    table_spacing: "Table spacing",
    appearance: "Appearance",
  }
  const changes = s.changedFields as Key[]
  const review = useRef<HTMLHeadingElement>(null)
  function value(source: typeof saved, key: Key) {
    switch (key) {
      case "entry_usd":
      case "budget_usd":
        return source === p ? (s.amounts.plan?.[key] ?? source[key]) : source[key]
      case "operations_refresh":
        return refreshRates[source.operations_refresh]
      case "period":
        return periods[source.period]
      case "policy":
        return policies[source.policy]
      case "table_spacing":
        return spacingOptions[source.table_spacing]
      case "appearance":
        return modes[source.appearance]
      default:
        return source.time_zone
    }
  }
  const impact = (key: Key) =>
    key === "appearance"
      ? "Workspace default"
      : key === "time_zone" || key === "table_spacing" || key === "operations_refresh"
        ? "Display only"
        : key === "period"
          ? "New rankings"
          : "New drafts"
  return (
    <form
      className="grid gap-y-5 gap-x-7 items-start text-sm @min-[49rem]:grid-cols-[minmax(0,1.8fr)_minmax(20rem,1fr)]"
      noValidate
      onSubmit={(e) => {
        e.preventDefault()
        if (!s.valid) focusIssue(e.currentTarget)
        else s.submit()
      }}
    >
      <div className="@container min-w-0">
        <FieldSet className="grid gap-3 @min-[38rem]:grid-cols-2">
          <FieldLegend className="w-full mb-1 font-semibold tracking-tight">
            <span className="flex gap-2 items-center">
              <NotebookPen aria-hidden className="size-4 text-primary" />
              New drafts
            </span>
          </FieldLegend>
          <p className="text-muted-foreground text-caption col-span-full">
            Existing drafts and active strategies keep their terms.
          </p>
          <div className="grid gap-3 grid-cols-2 @max-[20rem]:grid-cols-1">
            <InputField
              label="Budget · USD"
              id="default-budget"
              disabled={disabled}
              value={p.budget_usd}
              issue={s.amounts.budget}
              onDecimalChange={(budget_usd) => s.update({ budget_usd })}
            />
            <InputField
              label="Per entry · USD"
              id="default-entry"
              disabled={disabled}
              value={p.entry_usd}
              issue={s.amounts.entry}
              onDecimalChange={(entry_usd) => s.update({ entry_usd })}
            />
          </div>
          <Field>
            Holding policy
            <ChoiceMenu
              label="Default holding policy"
              disabled={disabled}
              className="w-full justify-between"
              options={policies}
              value={p.policy}
              onChange={(policy) => s.update({ policy })}
            />
          </Field>
        </FieldSet>
      </div>
      <div className="@container min-w-0 grid gap-4 border-t pt-4 @min-[49rem]:col-start-1 @min-[49rem]:row-start-2">
        <div>
          <FieldSet className="grid gap-2">
            <FieldLegend className="w-full mb-3 font-semibold tracking-tight">
              <span className="flex gap-2 items-center">
                <Monitor aria-hidden className="size-4 text-primary" />
                Display &amp; rankings
              </span>
            </FieldLegend>
            <div className="grid grid-cols-2 gap-3 @max-[20rem]:grid-cols-1">
              <Field>
                Period
                <ChoiceMenu
                  label="Default period"
                  value={period}
                  disabled={disabled}
                  options={periods}
                  className="w-full justify-between"
                  onChange={(period) => s.update({ period })}
                />
              </Field>
              <Field>
                Default appearance
                <ChoiceMenu
                  label="Default appearance"
                  value={p.appearance}
                  disabled={disabled}
                  options={modes}
                  className="w-full justify-between"
                  onChange={(appearance) => s.update({ appearance })}
                />
              </Field>
            </div>
            <Field className="@min-[38rem]:grid @min-[38rem]:grid-cols-2 @min-[38rem]:items-center @min-[38rem]:gap-x-3">
              <span className="font-medium">Table spacing</span>
              <Segments
                label="Table spacing"
                value={p.table_spacing}
                options={spacingOptions}
                disabled={disabled}
                onChange={(table_spacing) => s.update({ table_spacing })}
              />
              <p className="text-caption text-muted-foreground col-span-full">
                Auto adapts to screen height. Narrow tables leave room for names, amounts and
                actions.
              </p>
              {changes.includes("table_spacing") && !disabled && (
                <Button
                  type="button"
                  variant="outline"
                  className="@min-[49rem]/preferences:not-focus:hidden"
                  onClick={() => {
                    review.current?.focus({ preventScroll: true })
                    review.current?.scrollIntoView({ block: "start" })
                  }}
                >
                  Review changes
                </Button>
              )}
            </Field>
          </FieldSet>
          <FieldSet className="grid gap-2 mt-4 border-t pt-3">
            <FieldLegend className="font-semibold tracking-tight pe-3">
              <span className="flex gap-2 items-center">
                <Clock aria-hidden className="size-4 text-primary" />
                Time &amp; refresh
              </span>
            </FieldLegend>
            <div className="grid gap-3 @min-[37rem]:grid-cols-2 items-start">
              <InputField
                label="Time zone · IANA"
                id="zone"
                disabled={disabled}
                required
                value={p.time_zone}
                issue={s.zone ? undefined : "Use an IANA time zone such as Europe/Helsinki or UTC."}
                description="Display times use this zone. Report dates stay in UTC."
                onChange={(e) => s.update({ time_zone: e.target.value })}
              />
              <Field>
                Operations refresh
                <ChoiceMenu
                  className="w-full"
                  label="Operations refresh"
                  value={p.operations_refresh}
                  options={refreshRates}
                  disabled={disabled}
                  onChange={(operations_refresh) => s.update({ operations_refresh })}
                />
                <p className="text-caption text-muted-foreground">
                  Only while Operations is open. Server timing stays unchanged.
                </p>
              </Field>
            </div>
          </FieldSet>
        </div>
        <Collapsible className="border-t">
          <CollapsibleTrigger>Reset one default</CollapsibleTrigger>
          <CollapsibleContent>
            <p className="text-sm mb-2">
              Choose a value to restore in this form. Save to apply it to the workspace.
            </p>
            <div className="flex flex-wrap gap-2">
              {(Object.keys(resetLabels) as (keyof typeof baseline)[]).map((key) => (
                <Button
                  key={key}
                  type="button"
                  variant="outline"
                  disabled={disabled || p[key] === baseline[key]}
                  onClick={() => s.update({ [key]: baseline[key] })}
                >
                  {resetLabels[key]}
                </Button>
              ))}
            </div>
          </CollapsibleContent>
        </Collapsible>
      </div>
      <Card
        className={
          "gap-3 min-w-0 rounded-none! bg-transparent border-0 shadow-none wrap-anywhere @min-[49rem]:border-s @min-[49rem]:ps-6 @max-[49rem]:border-t @max-[49rem]:pt-3 @min-[49rem]:col-start-2 @min-[49rem]:row-start-1 @min-[49rem]:row-span-2 @min-[49rem]:sticky @min-[49rem]:top-4 " +
          (changes.length && changes.every((key) => impact(key) === "New drafts")
            ? "@max-[49rem]:row-start-2"
            : "")
        }
      >
        <h2
          id="settings-review"
          ref={review}
          tabIndex={-1}
          className="scroll-mt-4 text-base border-b pb-3 flex items-center justify-between gap-2"
        >
          {s.pending
            ? "Save awaiting readback"
            : s.conflict
              ? "Review the newer revision"
              : changes.length === 1
                ? "One unsaved change"
                : changes.length
                  ? changes.length + " unsaved changes"
                  : "Saved defaults"}
        </h2>
        {changes.length > 0 && !s.valid && !s.pending && !s.conflict && (
          <Button
            type="button"
            className="text-start justify-start text-warning"
            variant="outline"
            onClick={(event) => focusIssue(event.currentTarget.form!)}
          >
            Check invalid values
          </Button>
        )}
        {changes.map((key) => (
          <section
            aria-label={labels[key] + " change"}
            key={key}
            className="px-3 py-2 bg-picked border-s-2 border-primary text-sm"
          >
            <div className="flex justify-between flex-wrap items-center gap-1">
              <Button
                variant="plain"
                size="plain"
                type="button"
                disabled={disabled}
                className="min-h-target font-semibold underline underline-offset-4"
                onClick={(event) => focusSetting(event.currentTarget.form!, key)}
              >
                <span className="sr-only">Edit</span>
                {labels[key]}
              </Button>
              <span className="text-primary">{impact(key)}</span>
            </div>
            <div className="grid grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)] gap-2 items-end mt-2 tabular-nums">
              <div>
                <p className="text-caption text-muted-foreground">Saved</p>
                <strong className="text-lg">{value(saved, key)}</strong>
              </div>
              <ArrowRight aria-hidden className="size-4 mb-1.5 rtl:-scale-x-100" />
              <div className="text-end">
                <p className="text-caption text-muted-foreground">Proposed</p>
                <strong className="text-lg text-primary">{value(p, key) || "Missing"}</strong>
              </div>
            </div>
          </section>
        ))}
        <dl
          aria-label="Confirmed draft defaults"
          className="grid grid-cols-[minmax(0,1fr)_minmax(0,1.35fr)] gap-2 text-sm tabular-nums empty:hidden"
        >
          {(["budget_usd", "entry_usd", "policy"] as const)
            .filter((k) => !changes.includes(k))
            .map((k) => (
              <div key={k} className="contents">
                <dt className="text-muted-foreground">
                  {k === "entry_usd" ? "Per entry" : k === "policy" ? "Exit" : "Budget"}
                  {changes.length && !s.conflict ? " · unchanged" : ""}
                </dt>
                <dd className="text-end font-medium">
                  {k === "policy" ? policies[saved.policy] : formatDecimal(saved[k]) + " USD"}
                </dd>
              </div>
            ))}
        </dl>
        <EditActions
          state={s}
          title="Save defaults"
          valid={s.valid}
          labels={labels}
          afterDiscard={(form) => focusSetting(form, changes[0])}
        />
        {changes.includes("table_spacing") && !disabled && (
          <Button
            type="button"
            variant="ghost"
            className="@min-[49rem]/preferences:not-focus:hidden"
            onClick={(event) => focusSetting(event.currentTarget.form!, "table_spacing")}
          >
            Back to table spacing
          </Button>
        )}
        <section className="border-t pt-4 grid min-w-0 gap-2 @container/sample">
          <h3 className="font-semibold text-base">Saved display defaults</h3>
          <p className="text-caption text-muted-foreground">
            This table uses{" "}
            {saved.table_spacing === "standard" ? (
              "Standard"
            ) : (
              <>
                <span className="hidden @min-[18rem]/sample:inline">Compact</span>
                <span className="@min-[18rem]/sample:hidden">Standard</span>
              </>
            )}{" "}
            spacing at its current width.
          </p>
          <Table
            aria-label="Saved display defaults"
            density="records"
            className="table-fixed tabular-nums text-caption"
          >
            <TableBody>
              {(
                [
                  "appearance",
                  "table_spacing",
                  "period",
                  "time_zone",
                  "operations_refresh",
                ] as const
              ).map((key) => (
                <TableRow key={key}>
                  <TableHead scope="row" className="ps-0 font-normal w-1/2">
                    {labels[key]}
                  </TableHead>
                  <TableCell className="text-end font-medium pe-0">{value(saved, key)}</TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </section>
      </Card>
    </form>
  )
}
