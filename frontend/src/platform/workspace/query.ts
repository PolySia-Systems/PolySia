import { queryOptions, replaceEqualDeep, type QueryClient } from "@tanstack/react-query"
import * as workspace from "@/generated/workspace.cjs"
import { read, ReadError } from "@/platform/transport/read"
import { amounts, matches } from "@/domain/strategy"
import { instant, sameTime } from "@/domain/instant"
export type ResearchWorkspace = workspace.Result
type Stored = ResearchWorkspace["drafts"][number]
export type Selection = ResearchWorkspace["selections"][number]
type Defaults = Pick<ResearchWorkspace, "period" | "revision" | "preferences">
const key = (r: Selection) => r.family + ":" + r.address
const identical = (a: unknown, b: unknown) => replaceEqualDeep(a, b) === a
const positive = (v: number) => Number.isSafeInteger(v) && v > 0
function follows(before: Selection, after?: Selection) {
  if (
    !after ||
    after.revision < before.revision ||
    before.name !== after.name ||
    !sameTime(before.saved_at, after.saved_at) ||
    !identical(before.evidence, after.evidence) ||
    (before.first_budget_review &&
      !identical(before.first_budget_review, after.first_budget_review)) ||
    (before.budget_review && !after.budget_review)
  )
    return false
  return (
    before.revision !== after.revision ||
    (before.visible === after.visible &&
      before.note === after.note &&
      before.label === after.label &&
      identical(before.budget_review, after.budget_review) &&
      identical(before.first_budget_review, after.first_budget_review))
  )
}
function checkSnapshot(data: ResearchWorkspace, previous?: ResearchWorkspace) {
  const drafts = new Map(data.drafts.map((d) => [d.id, d]))
  const selections = new Map(data.selections.map((s) => [key(s), s]))
  if (
    !amounts(data.preferences) ||
    data.revision < 0 ||
    !Number.isSafeInteger(data.revision) ||
    drafts.size !== data.drafts.length ||
    selections.size !== data.selections.length ||
    data.drafts.some(
      (d) =>
        !amounts(d) ||
        !positive(d.revision) ||
        !d.name.trim() ||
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
        !e.source.trim() ||
        (e.rank !== null && !positive(e.rank)) ||
        !!first !== !!latest ||
        [first, latest].some(
          (b) =>
            b &&
            (s.family !== "predictions" ||
              !amounts(b) ||
              !b.source.trim() ||
              !b.reason.trim() ||
              instant(b.observed_at) === undefined)
        ) ||
        (first &&
          latest &&
          first.observation_id === latest.observation_id &&
          !identical(first, latest))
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
            (d.revision === next.revision && !matches(d, next))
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
const queryKey = ["workspace"] as const
// Only an actual, validated network result carries a read number. A cancellation can
// resolve with the previous cache object, and manual scoped publications are not reads.
let started = 0
const reads = new WeakMap<object, number>()
export const workspaceQuery = queryOptions({
  queryKey,
  queryFn: async ({ signal }): Promise<ResearchWorkspace> => {
    const number = ++started
    const data = await read(workspace, {}, signal)
    signal.throwIfAborted()
    reads.set(data, number)
    return data
  },
  // Check at the point of publication, after any intervening scoped receipts.
  structuralSharing: (previous, next) => {
    if (next && typeof next === "object" && reads.has(next))
      checkSnapshot(next as ResearchWorkspace, previous as ResearchWorkspace | undefined)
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
  if (older && (!data || (reads.get(data) ?? 0) <= fence)) data = await refresh()
  if (!data || (reads.get(data) ?? 0) <= fence)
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
