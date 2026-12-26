import grant from "@/generated/search.json"
import type { StartSearch } from "@/generated/api/types.gen"
import {
  hasVolume,
  metrics,
  type Board,
  type Period,
  type Market,
  type Metric,
} from "@/features/discovery/model/markets"
export type Scope = Pick<Board, "family" | "period" | "sort"> & {
  category: keyof typeof topics | "combos" | null
}
export type Page = Scope & { cursor?: string }

export const markets = {
  predictions: "Predictions",
  combos: "Combos",
  perps: "Perps",
} satisfies Record<Market, string>
import { periods } from "@/domain/preferences"
export { periods }
export const topics = { overall: "All categories", sports: "Sports", esports: "Esports" }
function isTopic(value: string): value is keyof typeof topics {
  return Object.hasOwn(topics, value)
}
export function marketScope(
  family: Market,
  period: Period,
  sort: Metric,
  topic = "overall"
): Scope {
  return {
    family,
    period,
    category:
      family === "perps"
        ? null
        : family === "combos"
          ? "combos"
          : isTopic(topic)
            ? topic
            : "overall",
    sort: hasVolume(family) ? sort : "pnl",
  }
}
export const defaultScope = (period: Period) => marketScope("predictions", period, "pnl")

export function rankingLabel({ family, period, sort, category }: Board, includeSort = true) {
  const topic =
    family === "predictions" && category ? topics[category as keyof typeof topics] : null
  return [markets[family], topic, periods[period], includeSort && "Rank by " + metrics[sort]]
    .filter(Boolean)
    .join(" · ")
}

export function search(page: Page) {
  const query = new URLSearchParams({ family: page.family, period: page.period, sort: page.sort })
  if (page.category) query.set("category", page.category)
  if (page.cursor) query.set("cursor", page.cursor)
  return query.toString()
}

// Presets are choices. Admission and readback use the published grant, including
// valid values between presets and counters from another tab.
type Grant = Pick<StartSearch, "units" | "cycles" | "minutes" | "enrich" | "settlements" | "trial">
type Flag = "enrich" | "settlements"
export const scheduledChecks = grant.scheduled_cycles
export const isScheduled = (cycles: number) => cycles >= scheduledChecks
export const attemptsFor = (cycles: number) => grant.attempts_per_check * cycles
const trialFlags = grant.trial_requires as Flag[]
const spareFlags = grant.spare_attempt as Flag[]
export const trialOptions = Object.fromEntries(trialFlags.map((key) => [key, true]))
export function withinGrant(key: "cycles" | "units" | "minutes" | "runs", value: number) {
  const { minimum, maximum } = grant[key]
  return Number.isSafeInteger(value) && value >= minimum && value <= maximum
}
export function grantIssue(scope: Grant) {
  const { units, cycles, minutes, trial } = scope
  if (
    trial !== undefined &&
    (!trial ||
      !withinGrant("runs", trial.max_runs) ||
      !trialFlags.every((key) => scope[key] === true))
  )
    return "Check the local run limit, history and market outcomes."
  if (!withinGrant("cycles", cycles))
    return `Choose ${grant.cycles.minimum}–${grant.cycles.maximum} checks.`
  const required = attemptsFor(cycles)
  if (!withinGrant("units", units) || units < required)
    return `Choose ${required}–${grant.units.maximum} attempts.`
  const duration = grant.minutes.minimum + grant.minutes_per_additional_check * (cycles - 1)
  if (!withinGrant("minutes", minutes) || minutes < duration)
    return `Choose ${duration}–${grant.minutes.maximum} minutes.`
  if (scope.enrich && !isScheduled(cycles))
    return `History needs at least ${scheduledChecks} checks.`
  if (units === required && spareFlags.some((key) => scope[key]))
    return `Allow more than ${required} attempts for extra checks.`
}
