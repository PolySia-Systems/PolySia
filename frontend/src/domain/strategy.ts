import { unit, exact, dollars, moneyGuidance, sameAmount } from "./amounts"
import type { DraftResponse } from "@/generated/api/types.gen"
import rules from "@/generated/entry.json"
import settings from "@/generated/choices.json"
export const guidance = settings.Builder

function options<T extends string>(keys: string[], labels: Record<T, string>) {
  return Object.fromEntries(keys.map((key) => [key, labels[key as T]])) as Record<T, string>
}
export const reviewRules = rules.reviews
export const initialExample =
  rules.initial_example as import("@/generated/api/types.gen").EntryIllustration
// The server owns acceptance and all calculations.
export type Plan = Pick<DraftResponse, "budget_usd" | "entry_usd" | "policy">
export type EntryQuote = import("@/generated/api/types.gen").Quote
export type Draft = import("@/generated/api/types.gen").PreviewData["body"]
export type Rules = NonNullable<Draft["rules"]>
export function edit({
  id,
  revision,
  name,
  address,
  budget_usd,
  entry_usd,
  policy,
  sizing,
  rules,
  edit_base,
}: DraftResponse): Draft {
  return {
    id,
    revision,
    name,
    address,
    budget_usd,
    entry_usd,
    policy,
    edit_base,
    ...(sizing && { sizing }),
    ...(rules && { rules }),
  }
}

// Presence determines whether timing evidence is required. Validate the values separately.
export function hasEntryWindow(rules?: Rules) {
  return (
    rules?.windows !== undefined ||
    rules?.first_seconds !== undefined ||
    rules?.last_seconds !== undefined
  )
}

// Normalize the outgoing copy only. An unfinished field stays as typed and
// must pass ruleIssues before either request can run.
export function normalizedRules(rules: Rules): Rules {
  const result = { ...rules }
  for (const key of Object.keys(rules) as (keyof Rules)[]) {
    const raw = rules[key]
    if (key.endsWith("_usd") && typeof raw === "string")
      Object.assign(result, { [key]: dollars(raw)?.value ?? raw })
  }
  return result
}
function sameRules(a?: Rules, b?: Rules) {
  if (!a || !b) return a === b
  a = normalizedRules(a)
  b = normalizedRules(b)
  return (Object.keys({ ...a, ...b }) as (keyof Rules)[]).every((key) =>
    key === "windows"
      ? a.windows?.length === b.windows?.length &&
        (a.windows ?? []).every(
          (w, i) => w.lower === b.windows?.[i].lower && w.upper === b.windows?.[i].upper
        )
      : JSON.stringify(a[key]) === JSON.stringify(b[key])
  )
}
export type Sizing = NonNullable<Draft["sizing"]>
export const sizes = options(guidance["sizing.mode"].choices, {
  fixed: "Fixed amount",
  minimum: "Market minimum",
  percentage: "Percentage of trader shares",
  mirror: "1:1 share target",
} satisfies Record<Sizing["mode"], string>)
export function sizeLabel(sizing?: Sizing) {
  return sizing?.mode === "percentage"
    ? sizing.percent + "% of trader shares"
    : sizes[sizing?.mode ?? "fixed"]
}
export const sameSize = (a?: Sizing, b?: Sizing) => a?.mode === b?.mode && a?.percent === b?.percent
export const policies = options(guidance.policy.choices, {
  hold_to_resolution: "Hold to resolution",
  exit_on_later_sale: "Exit on a later sale",
} satisfies Record<Plan["policy"], string>)
export function needsSuppliedReplay(draft: Pick<Draft, "rules" | "sizing">) {
  return !!draft.rules || draft.sizing?.mode === "percentage" || draft.sizing?.mode === "mirror"
}
export const suppliedReplayReason =
  "Public and recorded activity cannot verify all required action and market facts. Use Replay JSON with complete actions."
export const saleQuantities = { all: "Exit remaining shares", fraction: "Follow fraction sold" }
export function exitLabel(draft: Pick<Draft, "policy" | "rules">) {
  if (draft.policy !== "exit_on_later_sale") return policies[draft.policy]
  return draft.rules?.fraction_sold ? saleQuantities.fraction : saleQuantities.all + " on sale"
}
export function assessAmounts(plan: Plan) {
  const budget = dollars(plan.budget_usd)
  const entry = dollars(plan.entry_usd)
  const exceeds = !!budget && !!entry && entry.cents > budget.cents
  return {
    budget: !budget
      ? moneyGuidance
      : exceeds
        ? "Budget must cover the per-entry amount. Raise it or lower the entry."
        : undefined,
    entry: !entry
      ? moneyGuidance
      : exceeds
        ? "The entry must fit the budget. Enter at most " + budget.value + " USD."
        : undefined,
    plan:
      budget && entry && !exceeds
        ? { budget_usd: budget.value, entry_usd: entry.value, policy: plan.policy }
        : undefined,
  }
}
export function amounts(plan: Plan) {
  return assessAmounts(plan).plan
}

export function rangeIssue(row: NonNullable<Rules["windows"]>[number]) {
  const pattern = new RegExp(guidance["rules.windows.lower"].pattern)
  const parse = (value: string) => {
    if (!pattern.test(value)) return
    const n = exact(value)
    if (n <= 100n * unit) return n
  }
  const lower = parse(row.lower),
    upper = parse(row.upper)
  const reversed = lower !== undefined && upper !== undefined && lower >= upper
  const message = "Enter 0 to 100% with up to six decimal places."
  return {
    lower: lower === undefined ? message : reversed ? "From must be less than Until." : undefined,
    upper:
      upper === undefined ? message : reversed ? "Until must be greater than From." : undefined,
  }
}
export const samePlan = (a: Plan, b: Plan) =>
  a.policy === b.policy && a.budget_usd === b.budget_usd && a.entry_usd === b.entry_usd
const editBase = (draft: Draft) => ("edit_base" in draft ? draft.edit_base : undefined)
export const sameDraftInput = (a: Draft, b: Draft) =>
  sameSize(a.sizing, b.sizing) &&
  sameRules(a.rules, b.rules) &&
  editBase(a) === editBase(b) &&
  a.id === b.id &&
  a.revision === b.revision &&
  a.address === b.address &&
  a.name.trim() === b.name.trim() &&
  a.policy === b.policy &&
  sameAmount(a.budget_usd, b.budget_usd) &&
  sameAmount(a.entry_usd, b.entry_usd)

export function ruleIssues(r?: Rules) {
  const issues: Partial<Record<keyof Rules, string>> = {}
  if (!r) return issues
  if (
    r.windows !== undefined &&
    (r.windows.length < guidance["rules.windows"].minItems ||
      r.windows.length > guidance["rules.windows"].maxItems)
  )
    issues.windows = `Use ${guidance["rules.windows"].minItems}–${guidance["rules.windows"].maxItems} entry windows.`
  for (const k of Object.keys(r) as (keyof Rules)[]) {
    if (k === "version" || k === "windows" || r[k] === undefined) continue
    const schema = guidance[`rules.${k}`]
    const value = r[k]
    if (
      "minimum" in schema &&
      (typeof value !== "number" ||
        !Number.isSafeInteger(value) ||
        value < schema.minimum ||
        value > schema.maximum)
    )
      issues[k] = `Enter ${schema.minimum}–${schema.maximum} ${schema.unit}.`
    if (
      "pattern" in schema &&
      (k.endsWith("_usd")
        ? !dollars(String(value))
        : !new RegExp(schema.pattern).test(String(value)))
    )
      issues[k] = k.endsWith("_usd")
        ? moneyGuidance
        : "Use a nonnegative amount with up to six decimals."
    if (
      "itemPattern" in schema &&
      Array.isArray(value) &&
      (value.length > schema.maxItems ||
        value.some((id) => !new RegExp(schema.itemPattern).test(id)))
    ) {
      issues[k] = `Use up to ${schema.maxItems} valid ${schema.unit}, separated by commas.`
    }
  }
  for (const k of ["tags", "conditions", "outcomes"] as const) {
    const except = `exclude_${k}` as const
    const entries = [...(r[k] ?? []), ...(r[except] ?? [])]
    if (entries.length !== new Set(entries).size) {
      for (const field of [k, except])
        if (r[field]) issues[field] = "Remove duplicate or conflicting IDs."
    }
  }
  if (r.scope === "selected" && !r.tags && !r.conditions && !r.outcomes)
    issues.tags = "Include at least one tag, condition or outcome for selected markets."
  if (!issues.price_min && !issues.price_max) {
    const lo = exact(r.price_min ?? "0"),
      hi = exact(r.price_max ?? "1")
    if (lo > hi || hi > unit || lo === unit || !hi) {
      const reason = "Use an ordered interval within 0–1 USD that includes a tradable price."
      if (lo > hi || lo >= unit) issues.price_min = reason
      if (lo > hi || hi > unit || !hi) issues.price_max = reason
    }
  }
  for (const k of ["adverse_cents", "slippage_cents"] as const)
    if (!issues[k] && r[k] && exact(r[k]) > 100n * unit) issues[k] = "Use 0–100 cents per share."
  for (const k of ["stop_loss", "take_profit"] as const)
    if (!issues[k] && r[k]) {
      const percent = exact(r[k])
      if (!percent || percent >= 100n * unit)
        issues[k] = "Use a percentage above zero and below 100."
    }
  if (!issues.sell_floor) {
    if (r.stop_loss || r.take_profit) {
      const floor = r.sell_floor && exact(r.sell_floor)
      if (!floor || floor >= unit)
        issues.sell_floor = "Set a floor above 0 and below 1 USD per share."
    } else if (r.sell_floor) issues.sell_floor = "Set a trigger or clear the floor."
  }
  return issues
}
