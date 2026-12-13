import { useLayoutEffect } from "react"
import { queryOptions, replaceEqualDeep, type QueryClient } from "@tanstack/react-query"
import * as workspace from "@/generated/workspace.cjs"
import { read, ReadError } from "@/platform/transport/read"
import {
  matchingScope,
  validDefinitions,
  validStanding,
  supportedCategory,
  standingSource,
  sampleSource,
} from "@/domain/ranking"
import { amounts } from "@/domain/strategy"
import { instant } from "@/domain/instant"
export type ResearchWorkspace = workspace.Result
type Stored = ResearchWorkspace["drafts"][number]
export type Selection = ResearchWorkspace["selections"][number]
type Defaults = Pick<ResearchWorkspace, "period" | "revision" | "preferences">
const key = (r: Selection) => r.family + ":" + r.address
const identical = (a: unknown, b: unknown) => replaceEqualDeep(a, b) === a
const positive = (v: number) => Number.isSafeInteger(v) && v > 0
// Compare the entire versioned value. The only representation change we
// accept for immutable timestamps is an equivalent instant.
function observation<T extends { observed_at: string }>(value: T | undefined) {
  if (!value) return
  return {
    ...value,
    observed_at: instant(value.observed_at),
    ...("provider_at" in value && typeof value.provider_at === "string"
      ? { provider_at: instant(value.provider_at) }
      : {}),
    ...("standing_observed_at" in value && typeof value.standing_observed_at === "string"
      ? { standing_observed_at: instant(value.standing_observed_at) }
      : {}),
  }
}
function version(s: Selection) {
  return {
    ...s,
    saved_at: instant(s.saved_at),
    evidence: observation(s.evidence),
    first_budget_review: observation(s.first_budget_review),
    budget_review: observation(s.budget_review),
  }
}
function follows(before: Selection, after?: Selection) {
  if (!after || after.revision < before.revision) return false
  const a = version(before),
    b = version(after)
  if (a.revision === b.revision) return identical(a, b)
  return (
    a.name === b.name &&
    a.saved_at === b.saved_at &&
    identical(a.evidence, b.evidence) &&
    (!a.first_budget_review || identical(a.first_budget_review, b.first_budget_review)) &&
    (!a.budget_review ||
      (!!b.budget_review &&
        (a.budget_review.observation_id !== b.budget_review.observation_id ||
          identical(a.budget_review, b.budget_review))))
  )
}
function validLinks(
  data: ResearchWorkspace,
  drafts: Map<string, Stored>,
  previous?: ResearchWorkspace
) {
  const links = data.linked_runs ?? []
  const runs = new Map(links.map((r) => [r.run_id, r]))
  if (
    runs.size !== links.length ||
    previous?.linked_runs?.some((r) => !identical(r, runs.get(r.run_id)))
  )
    return false
  // A later edit can change the name and wallet. Compare only the same draft revision.
  const versions = new Map<string, Pick<Stored, "address" | "name">>()
  for (const d of [...(previous?.drafts ?? []), ...data.drafts])
    versions.set(d.id + ":" + d.revision, d)
  return links.every((r) => {
    const current = drafts.get(r.draft_id)
    if (
      !current ||
      !positive(r.draft_revision) ||
      r.draft_revision > current.revision ||
      !Number.isSafeInteger(r.start_ms) ||
      r.run_id !== r.run_id.toLowerCase()
    )
      return false
    const key = r.draft_id + ":" + r.draft_revision
    const known = versions.get(key)
    versions.set(key, r)
    return !known || (known.address === r.address && known.name === r.name)
  })
}
function checkSnapshot(data: ResearchWorkspace, previous?: ResearchWorkspace) {
  const drafts = new Map(data.drafts.map((d) => [d.id, d]))
  const observations = new Set<string>()
  const repeated = (id?: string) => {
    if (!id) return false
    if (observations.has(id)) return true
    observations.add(id)
    return false
  }
  const selections = new Map(data.selections.map((s) => [key(s), s]))
  if (
    !amounts(data.preferences) ||
    data.revision < 0 ||
    !Number.isSafeInteger(data.revision) ||
    drafts.size !== data.drafts.length ||
    !validLinks(data, drafts, previous) ||
    selections.size !== data.selections.length ||
    data.drafts.some(
      (d) =>
        !amounts(d) ||
        !positive(d.revision) ||
        !d.name.trim() ||
        d.name !== d.name.trim() ||
        d.id !== d.id.toLowerCase() ||
        !d.preview.trim() ||
        !selections.has("predictions:" + d.address)
    ) ||
    data.selections.some((s) => {
      const e = s.evidence,
        first = s.first_budget_review,
        latest = s.budget_review
      return (
        !positive(s.revision) ||
        s.address !== e.address ||
        s.name !== e.name ||
        (e.family !== undefined && s.family !== e.family) ||
        instant(s.saved_at) === undefined ||
        instant(e.observed_at) === undefined ||
        (e.provider_at != null && instant(e.provider_at) === undefined) ||
        (e.standing_observed_at != null && instant(e.standing_observed_at) === undefined) ||
        e.source !== standingSource(s.family) ||
        !supportedCategory(s.family, e.category) ||
        (e.standing_available === false &&
          (e.rank !== null || e.pnl !== null || e.volume !== null)) ||
        (e.standing_stale === true && !e.stale) ||
        (e.observation_id !== undefined &&
          (e.stale ||
            (e.standing_observed_at != null &&
              instant(e.observed_at) !== instant(e.standing_observed_at)))) ||
        (e.sort !== undefined &&
          e.standing_observed_at != null &&
          instant(e.observed_at) !== instant(e.standing_observed_at)) ||
        (e.provider_at != null && instant(e.provider_at)! > instant(e.observed_at)!) ||
        !validStanding(s.family, e) ||
        (e.sort !== undefined && e.sort !== "pnl") ||
        (e.definitions && !validDefinitions(s.family, e.category, e.period, e.definitions)) ||
        (e.standing_scope != null && !matchingScope(e.standing_scope, s.family, e.category)) ||
        repeated(e.observation_id) ||
        repeated(first?.observation_id) ||
        (first?.observation_id !== latest?.observation_id && repeated(latest?.observation_id)) ||
        !!first !== !!latest ||
        [first, latest].some(
          (b) =>
            b &&
            (s.family !== "predictions" ||
              !amounts(b) ||
              b.source !== sampleSource ||
              (b.minimum_cost !== null &&
                (!/^\d+(?:\.\d+)?$/.test(b.minimum_cost) || !/[1-9]/.test(b.minimum_cost))) ||
              (b.status !== "insufficient_evidence" && b.minimum_cost === null) ||
              !b.reason.trim() ||
              instant(b.observed_at) === undefined)
        ) ||
        (first &&
          latest &&
          first.observation_id === latest.observation_id &&
          !identical(observation(first), observation(latest)))
      )
    }) ||
    (previous &&
      (previous.revision > data.revision ||
        (previous.revision === data.revision &&
          (previous.period !== data.period ||
            !identical(previous.preferences, data.preferences))) ||
        previous.drafts.some((d) => {
          const next = drafts.get(d.id)
          return (
            !next ||
            d.revision > next.revision ||
            (d.revision === next.revision && !identical(d, next))
          )
        }) ||
        previous.selections.some((s) => !follows(s, selections.get(key(s))))))
  ) {
    throw new ReadError("Workspace identities, evidence or revisions could not be verified.")
  }
  try {
    new Intl.DateTimeFormat("en", { timeZone: data.preferences.time_zone })
  } catch {
    throw new ReadError("The saved time zone is unavailable in this browser.")
  }
  return data
}
// Consult the currently reviewed and dispatched evidence at publication, even
// for reads started by focus or reconnect. The feature keeps the observation.
type Check = (records: Selection[]) => void
const checks = new WeakMap<QueryClient, Set<Check>>()
export function useWorkspaceEvidence(client: QueryClient, check: Check) {
  useLayoutEffect(() => {
    const active = checks.get(client) ?? new Set<Check>()
    checks.set(client, active)
    active.add(check)
    return () => {
      active.delete(check)
    }
  }, [client, check])
}
const queryKey = ["workspace"] as const
// Only an actual, validated network result carries a read number. A cancellation can
// resolve with the previous cache object, and manual scoped publications are not reads.
let started = 0
const reads = new WeakMap<object, { number: number; validate: () => void }>()
function readNumber(value: ResearchWorkspace) {
  return reads.get(value)?.number ?? 0
}
export const workspaceQuery = queryOptions({
  queryKey,
  queryFn: async ({ signal, client }): Promise<ResearchWorkspace> => {
    const number = ++started
    const data = await read(workspace, {}, signal)
    signal.throwIfAborted()
    reads.set(data, {
      number,
      validate: () => {
        checkSnapshot(data, client.getQueryData<ResearchWorkspace>(queryKey))
        for (const check of checks.get(client) ?? []) check(data.selections)
      },
    })
    return data
  },
  // Check at the point of publication, after any intervening scoped receipts.
  structuralSharing: (previous, next) => {
    if (next && typeof next === "object") reads.get(next)?.validate()
    return replaceEqualDeep(previous, next)
  },
  staleTime: Infinity,
  refetchOnWindowFocus: "always",
  refetchOnReconnect: "always",
  retryOnMount: false,
  networkMode: "always",
  retry: false,
})
export async function readBack(client: QueryClient) {
  const fence = started
  const older = client.isFetching({ queryKey }) > 0
  // Same-turn callers share the next read. An older in-flight request may finish
  // normally, but its result cannot establish anything about this operation.
  await Promise.resolve()
  const refresh = () => client.fetchQuery({ ...workspaceQuery, staleTime: 0 })
  let data: ResearchWorkspace | undefined
  try {
    data = await refresh()
  } catch (error) {
    if (!older || started > fence) throw error
  }
  if (older && (!data || readNumber(data) <= fence)) data = await refresh()
  if (!data || readNumber(data) <= fence)
    throw new ReadError("No current server read. Check the saved record again.")
  return data
}
export function publishPreferences(client: QueryClient, value: Defaults) {
  const data = client.setQueryData<ResearchWorkspace>(
    queryKey,
    (old) =>
      old &&
      checkSnapshot(
        { ...old, period: value.period, preferences: value.preferences, revision: value.revision },
        old
      )
  )
  if (!data) throw new ReadError("Workspace unavailable.")
  return { period: data.period, preferences: data.preferences, revision: data.revision }
}
export function publishDraft(client: QueryClient, draft: Stored) {
  const data = client.setQueryData<ResearchWorkspace>(
    queryKey,
    (old) =>
      old &&
      checkSnapshot(
        { ...old, drafts: [draft, ...old.drafts.filter((d) => d.id !== draft.id)] },
        old
      )
  )
  return data?.drafts.find((d) => d.id === draft.id)
}
