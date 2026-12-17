import type { NamedMarket } from "@/domain/target"
import { FieldSet, FieldLegend, FieldDescription } from "@/components/ui/field"
import { Button } from "@/components/ui/button"
import { observationTime } from "@/platform/format/time"
import type { Rules } from "@/domain/strategy"
import type { BuilderState } from "../state/use-builder"
import { defaults } from "./rules"

function matchingRule(r: Rules | undefined, m: NamedMarket) {
  if (r?.exclude_conditions?.includes(m.condition_id))
    return { label: "Excluded market", outcome: undefined }
  if (r?.exclude_outcomes?.includes(m.asset_id))
    return { label: "Excluded outcome", outcome: m.outcome }
  if (r?.outcomes?.includes(m.asset_id)) return { label: "Selected outcome", outcome: m.outcome }
  if (r?.conditions?.includes(m.condition_id))
    return { label: "Selected market", outcome: undefined }
}
export function MarketLabel({ value, market }: { value?: Rules; market?: NamedMarket }) {
  const match = market && matchingRule(value, market)
  if (!match) return null
  return (
    <p className="text-sm font-medium">
      {match.label} · {market.question} ·{" "}
      {match.outcome ??
        (value?.outcomes?.length || value?.exclude_outcomes?.length
          ? "Outcome filters apply"
          : "All outcomes")}
    </p>
  )
}
export function MarketChoice({
  state: s,
  market: m,
}: {
  state: BuilderState
  market: NamedMarket
}) {
  const r = s.input.rules ?? defaults
  const restricted = !!(r.tags || r.outcomes || r.conditions)
  const excluded =
    r.exclude_conditions?.includes(m.condition_id) || r.exclude_outcomes?.includes(m.asset_id)
  const selected = r.conditions?.includes(m.condition_id) || r.outcomes?.includes(m.asset_id)
  const match = matchingRule(r, m)
  function apply(update: Partial<Rules>) {
    s.change({ rules: { ...r, ...update } })
    s.editRules(true)
    requestAnimationFrame(() => document.getElementById("entry-timing")?.focus())
  }
  return (
    <FieldSet disabled={s.locked || s.different} className="gap-2 border-y py-3 wrap-anywhere">
      <FieldLegend>Market from public positions</FieldLegend>
      <strong>
        {m.question} · {m.outcome}
      </strong>
      <div className="text-caption text-muted-foreground">
        <p>
          {m.slug} · {observationTime(m.observed_at, s.preferences.time_zone, true)}
        </p>
        <p>Condition {m.condition_id}</p>
        <p>Token {m.asset_id}</p>
      </div>
      <p>
        {match ? match.label + " · " : ""}This choice edits the market rules only. Your draft wallet
        stays the same.
      </p>
      <div className="flex flex-wrap gap-2">
        <Button
          disabled={restricted || excluded}
          onClick={() => apply({ scope: "selected", conditions: [m.condition_id] })}
        >
          Only this market
        </Button>
        <Button
          disabled={restricted || excluded}
          onClick={() =>
            apply({ scope: "selected", conditions: [m.condition_id], outcomes: [m.asset_id] })
          }
        >
          Only {m.outcome}
        </Button>
        <Button
          variant="outline"
          disabled={selected || excluded}
          onClick={() =>
            apply({ exclude_conditions: [...(r.exclude_conditions ?? []), m.condition_id] })
          }
        >
          Exclude market
        </Button>
        <Button
          variant="outline"
          disabled={selected || excluded}
          onClick={() => apply({ exclude_outcomes: [...(r.exclude_outcomes ?? []), m.asset_id] })}
        >
          Exclude {m.outcome}
        </Button>
      </div>
      {(excluded || restricted) && (
        <FieldDescription>
          {excluded
            ? "Excluded here. Remove the conflicting exclusion"
            : "Existing selections kept. Review the included groups"}{" "}
          in Markets and exclusions before replacing the scope.
        </FieldDescription>
      )}
    </FieldSet>
  )
}
