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
export function sameRules(a?: Rules, b?: Rules) {
  if (!a || !b) return a === b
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
// Keep supplied quote and retained minimum precision when checking consistency.
export const unit = 10n ** 18n
export function exact(text: unknown) {
  if (typeof text !== "string" || !/^\d{1,20}(?:\.\d{1,18})?$/.test(text))
    throw new Error("Unverified decimal in sample.")
  const [whole, fraction = ""] = text.split(".")
  return BigInt(whole + fraction.padEnd(18, "0"))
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
export function amounts(plan: Plan) {
  const budget = dollars(plan.budget_usd)
  const entry = dollars(plan.entry_usd)
  if (!budget || !entry || entry.cents > budget.cents) return
  return { budget_usd: budget.value, entry_usd: entry.value, policy: plan.policy }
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
