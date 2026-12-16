import { Button } from "@/components/ui/button"
import { Collapsible, CollapsibleTrigger, CollapsibleContent } from "@/components/ui/collapsible"
import { formatDecimal } from "@/financial/decimal"
import { Field, FieldGroup, FieldLabel } from "@/components/ui/field"
import { Input } from "@/components/ui/input"
import { Alert } from "@/components/ui/alert"
import { Card } from "@/components/ui/card"
import { ChoiceMenu } from "@/components/controls"
import { policies } from "@/domain/strategy"
import type { useDefaults } from "../state/use-settings"
import { EditActions } from "@/components/edit-actions"
import { periods, modes, initialPreferences as baseline } from "@/domain/preferences"
export function Preferences({ state: s }: { state: ReturnType<typeof useDefaults> }) {
  const p = s.input,
    period = p.period
  const saved = s.current
  const resetLabels = {
    period: "Period · " + periods[baseline.period],
    appearance: "Appearance · " + modes[baseline.appearance],
    time_zone: "Time zone · " + baseline.time_zone,
    budget_usd: "Budget · " + baseline.budget_usd + " USD",
    entry_usd: "Entry · " + baseline.entry_usd + " USD",
    policy: "Exit · " + policies[baseline.policy],
  }
  const disabled = s.busy || !!s.pending || s.discard
  return (
    <Card className="p-5 min-w-0 gap-5 wrap-anywhere">
      <div>
        <h2>Workspace defaults</h2>
        <p className="mt-1 text-muted-foreground text-sm">
          For new drafts and default rankings. Existing drafts and the appearance override for this
          tab stay intact.
        </p>
      </div>
      <form
        onSubmit={(e) => {
          e.preventDefault()
          s.submit()
        }}
      >
        <FieldGroup>
          <div className="grid grid-cols-2 gap-3 @max-[30rem]:grid-cols-1">
            <Field>
              Period
              <ChoiceMenu
                label="Default period"
                value={period}
                disabled={disabled}
                options={periods}
                onChange={(period) => s.change({ ...s.input, period })}
              />
            </Field>
            <Field>
              Appearance
              <ChoiceMenu
                label="Default appearance"
                value={p.appearance}
                disabled={disabled}
                options={modes}
                onChange={(appearance) => s.update({ appearance })}
              />
            </Field>
          </div>
          <Field>
            <FieldLabel htmlFor="zone">Time zone · IANA</FieldLabel>
            <Input
              disabled={disabled}
              required
              id="zone"
              value={p.time_zone}
              aria-invalid={!s.zone}
              aria-describedby={s.zone ? undefined : "zone-error"}
              onChange={(e) => s.update({ time_zone: e.target.value })}
            />
          </Field>
          {!s.zone && (
            <Alert id="zone-error">Use an IANA time zone such as Europe/Helsinki or UTC.</Alert>
          )}
          <div className="grid grid-cols-2 gap-3 @max-[30rem]:grid-cols-1">
            <Field>
              <FieldLabel htmlFor="default-budget">Budget · USD</FieldLabel>
              <Input
                id="default-budget"
                disabled={disabled}
                inputMode="decimal"
                aria-invalid={s.zone && !s.valid}
                aria-describedby={s.zone && !s.valid ? "defaults-error" : undefined}
                value={p.budget_usd}
                onChange={(e) => s.update({ budget_usd: e.target.value })}
              />
            </Field>
            <Field>
              <FieldLabel htmlFor="default-entry">Per entry · USD</FieldLabel>
              <Input
                id="default-entry"
                disabled={disabled}
                inputMode="decimal"
                aria-invalid={s.zone && !s.valid}
                aria-describedby={s.zone && !s.valid ? "defaults-error" : undefined}
                value={p.entry_usd}
                onChange={(e) => s.update({ entry_usd: e.target.value })}
              />
            </Field>
          </div>
          {!s.valid && s.zone && (
            <Alert id="defaults-error">
              Enter 0.01 to 1,000,000 USD with up to two decimals. The entry must fit the budget.
            </Alert>
          )}
          <Field>
            Holding policy
            <ChoiceMenu
              label="Default holding policy"
              disabled={disabled}
              options={policies}
              value={p.policy}
              onChange={(policy) => s.update({ policy })}
            />
          </Field>
          <Collapsible>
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
          <div className="rounded-lg p-3 bg-muted text-sm">
            <h3>Confirmed · revision {s.current.revision}</h3>
            <p>
              {periods[s.current.period]} · {modes[saved.appearance]} · {saved.time_zone}
            </p>
            <p>
              {formatDecimal(saved.budget_usd)} USD · {formatDecimal(saved.entry_usd)} USD per entry
              · {policies[saved.policy]}
            </p>
          </div>
          <EditActions state={s} title="Save defaults" valid={s.valid} />
        </FieldGroup>
      </form>
    </Card>
  )
}
