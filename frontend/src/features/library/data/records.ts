import { publicPredictions, matchingScope } from "@/domain/ranking"
import { instant } from "@/domain/instant"
import * as edit from "@/generated/selectionEdit.cjs"
import * as review from "@/generated/selectionReview.cjs"
import * as settings from "@/generated/settings.cjs"
import { read, ReadError } from "@/platform/transport/read"
import { amounts, samePlan } from "@/domain/strategy"
export type Options = settings.Result
export type Bookmark = edit.Request["body"]
const sameSettings = (a: Options, b: Options) =>
  a.period === b.period &&
  samePlan(a.preferences, b.preferences) &&
  a.preferences.appearance === b.preferences.appearance &&
  a.preferences.time_zone === b.preferences.time_zone
export async function saveOptions(body: Options) {
  const plan = amounts(body.preferences)
  if (!plan) throw new ReadError("Check budget and allowance.", 0)
  const normalized = { ...body, preferences: { ...body.preferences, ...plan } }
  const value = await read(settings, { body: normalized })
  if (value.revision !== body.revision + 1 || !sameSettings(normalized, value))
    throw new ReadError("Unverified preferences.")
  return value
}
export async function updateBookmark(body: Bookmark, name: string) {
  const response = await read(edit, { body })
  if (
    response.address !== body.address ||
    response.family !== body.family ||
    response.name !== name ||
    response.revision !== body.revision + 1 ||
    response.visible !== body.visible
  )
    throw new ReadError("Unverified bookmark.")
}
type Baseline = {
  address: string
  saved_at: string
  evidence: import("@/generated/workspace.cjs").Result["selections"][number]["evidence"]
}
export async function compareSaved(record: Baseline, signal: AbortSignal) {
  const data = await read(review, { query: { address: record.address } }, signal)
  const { context, baseline, rank_change: change, current, reason } = data
  const original = record.evidence
  const scope = original.standing_scope
  const saved = instant(record.saved_at),
    prior = instant(baseline.observed_at),
    now = instant(current?.observed_at)
  const scoped =
    matchingScope(scope, "predictions", original.category) && original.source === publicPredictions
  const comparable =
    scoped &&
    context &&
    context.period === original.period &&
    context.category === scope?.category &&
    context.source === original.source
  const validRank =
    baseline.rank !== null &&
    baseline.rank === original.rank &&
    original.standing_available === true &&
    original.standing_stale === false
  const clock = instant(original.standing_observed_at)
  const waiting = reason === "awaiting_observation"
  const later =
    reason === "rank_changed" ||
    reason === "rank_unchanged" ||
    reason === "unranked" ||
    reason === "no_standing"
  if (
    data.address !== record.address ||
    saved === undefined ||
    saved !== instant(data.saved_at) ||
    !data.explanation.trim() ||
    (reason === "baseline_scope" ? context !== null || scoped : !comparable) ||
    (reason === "baseline_clock" && clock !== undefined && clock <= saved) ||
    (reason === "baseline_rank" &&
      original.rank !== null &&
      original.standing_available === true &&
      original.standing_stale === false) ||
    (reason === "baseline_scope" || reason === "baseline_clock"
      ? baseline.observed_at !== null || baseline.rank !== null || current !== null
      : prior === undefined ||
        prior > saved ||
        prior !== instant(original.standing_observed_at) ||
        (reason === "baseline_rank" ? baseline.rank !== null || current !== null : !validRank)) ||
    (reason === "current_unavailable" && current !== null) ||
    (reason === "current_stale" && now === undefined) ||
    (waiting &&
      (now === undefined ||
        prior === undefined ||
        now < prior ||
        now > saved ||
        (now === prior && current?.rank !== baseline.rank))) ||
    (later && (now === undefined || now <= saved)) ||
    ((reason === "no_standing" || reason === "unranked") && current?.rank !== null) ||
    (change &&
      (!current?.rank ||
        !baseline.rank ||
        current.rank === baseline.rank ||
        Math.abs(current.rank - baseline.rank) !== change.places ||
        current.rank < baseline.rank !== (change.direction === "toward_first"))) ||
    (data.status === "unchanged" && (!baseline.rank || current?.rank !== baseline.rank))
  )
    throw new ReadError("This review could not be tied to the original standing.")
  return data
}
