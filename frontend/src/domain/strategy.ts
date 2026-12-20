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
export type Plan = Pick<
  import("@/generated/api/types.gen").DraftResponse,
  "budget_usd" | "entry_usd" | "policy"
>
export type EntryQuote = import("@/generated/api/types.gen").Quote
export type Draft = import("@/generated/api/types.gen").PreviewData["body"]
export type Rules = NonNullable<Draft["rules"]>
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
// Keep supplied quote and retained minimum precision when checking consistency.
export const unit = 10n ** 18n
export function exact(text: unknown) {
  if (typeof text !== "string" || !/^\d{1,20}(?:\.\d{1,18})?$/.test(text))
    throw new Error("Unverified decimal in sample.")
  const [whole, fraction = ""] = text.split(".")
  return BigInt(whole + fraction.padEnd(18, "0"))
}
export function decimal(amount: bigint, places = 0) {
  const fraction = (amount % unit)
    .toString()
    .padStart(18, "0")
    .replace(/0+$/, "")
    .padEnd(places, "0")
  return String(amount / unit) + (fraction ? "." + fraction : "")
}

// Retain the source scale for public subtotals and partial shared positions.
export function scaled(raw: string) {
  const [whole, fraction = ""] = raw.split(".")
  if (!/^\d{1,512}(?:\.\d{1,256})?$/.test(raw)) throw new Error("Unverified decimal.")
  return BigInt(whole + fraction.padEnd(256, "0"))
}
export function dollars(raw: string) {
  if (!/^[0-9]{1,7}(?:\.[0-9]{1,2})?$/.test(raw)) return
  const [whole, fraction = ""] = raw.split(".")
  const cents = BigInt(whole + fraction.padEnd(2, "0"))
  if (cents > 0n && cents <= 100000000n)
    return { cents, value: BigInt(whole) + "." + fraction.padEnd(2, "0") }
}
export function assessAmounts(plan: Plan) {
  const budget = dollars(plan.budget_usd)
  const entry = dollars(plan.entry_usd)
  const exceeds = !!budget && !!entry && entry.cents > budget.cents
  const amount = "Use 0.01 to 1,000,000 USD with up to two decimals."
  return {
    budget: !budget
      ? amount
      : exceeds
        ? "Budget must cover the per-entry amount. Raise it or lower the entry."
        : undefined,
    entry: !entry
      ? amount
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
  const valid = (value: string) =>
    new RegExp(guidance["rules.windows.lower"].pattern).test(value) && exact(value) <= 100n * unit
  const lower = valid(row.lower),
    upper = valid(row.upper)
  const reversed = lower && upper && exact(row.lower) >= exact(row.upper)
  const message = "Enter 0 to 100% with up to six decimal places."
  return {
    lower: !lower ? message : reversed ? "From must be less than Until." : undefined,
    upper: !upper ? message : reversed ? "Until must be greater than From." : undefined,
  }
}
export const samePlan = (a: Plan, b: Plan) =>
  a.policy === b.policy && a.budget_usd === b.budget_usd && a.entry_usd === b.entry_usd
export function sameAmount(left: string, right: string) {
  const value = dollars(left)
  return left === right || (!!value && value.cents === dollars(right)?.cents)
}
export const editBase = (draft: Draft) => ("edit_base" in draft ? draft.edit_base : undefined)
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
      (!new RegExp(schema.pattern).test(String(value)) ||
        (k.endsWith("_usd") && !dollars(String(value))))
    )
      issues[k] = k.endsWith("_usd")
        ? "Use a positive USD amount up to 1,000,000 with up to two decimals."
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
    if (!issues[k] && r[k] && (!exact(r[k]) || exact(r[k]) >= 100n * unit))
      issues[k] = "Use a percentage above zero and below 100."
  if (!issues.sell_floor) {
    if (r.stop_loss || r.take_profit) {
      if (!r.sell_floor || !exact(r.sell_floor) || exact(r.sell_floor) >= unit)
        issues.sell_floor = "Set a floor above 0 and below 1 USD per share."
    } else if (r.sell_floor) issues.sell_floor = "Set a trigger or clear the floor."
  }
  return issues
}
