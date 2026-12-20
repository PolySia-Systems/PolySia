import { useCallback, useLayoutEffect, useRef, useState } from "react"
import { validDecision } from "@/domain/decision"
import { workspace as callWorkspace } from "@/generated/api/sdk.gen"
import { identical } from "@/platform/transport/values"
import { checkEvidence } from "./evidence"
import { observation } from "@/domain/observation"
import {
  queryOptions,
  replaceEqualDeep,
  useQueryClient,
  type QueryClient,
} from "@tanstack/react-query"
import { policy, ReadError } from "@/platform/transport/client"
import { validOriginal } from "@/domain/ranking"
import { amounts, exact } from "@/domain/strategy"
import { instant, validZone } from "@/domain/instant"
export type ResearchWorkspace = import("@/generated/api/types.gen").WorkspaceResponse
type Stored = ResearchWorkspace["drafts"][number]
export type Selection = ResearchWorkspace["selections"][number]
type Defaults = Pick<ResearchWorkspace, "period" | "revision" | "preferences">
const key = (r: Selection) => r.family + ":" + r.address
const positive = (v: number) => Number.isSafeInteger(v) && v > 0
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
    (!a.budget_review || !!b.budget_review)
  )
}
function followsDraft(before: Stored, after?: Stored) {
  if (!after || after.revision < before.revision) return false
  if (after.revision > before.revision) return true
  const regenerated = { ...before, preview: after.preview }
  if (before.edit_base === after.edit_base) return identical(regenerated, after)
  // Reused revision after restore. The editor keeps the former base until explicit review.
  const sameTerms = identical(
    { ...regenerated, edit_base: after.edit_base, terms_id: after.terms_id },
    after
  )
  return sameTerms === (before.terms_id === after.terms_id)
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
// A contradictory settings revision forbids applying an old tab's edit.
// An unrelated draft conflict cannot authorize or settle a settings change.
const disputed = new WeakSet<QueryClient>()
export function disputedPreferences(client: QueryClient) {
  return disputed.has(client)
}
function checkSnapshot(client: QueryClient, data: ResearchWorkspace, previous?: ResearchWorkspace) {
  const drafts = new Map(data.drafts.map((d) => [d.id, d]))
  const selections = new Map(data.selections.map((s) => [key(s), s]))
  if (
    previous &&
    (previous.revision > data.revision ||
      (previous.revision === data.revision &&
        (previous.period !== data.period || !identical(previous.preferences, data.preferences))))
  ) {
    disputed.add(client)
    throw new ReadError("The saved settings revision changed unexpectedly.")
  }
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
      const first = s.first_budget_review,
        latest = s.budget_review
      return (
        !positive(s.revision) ||
        !validOriginal(s) ||
        !!first !== !!latest ||
        [first, latest].some(
          (b) =>
            b &&
            (s.family !== "predictions" ||
              !amounts(b) ||
              !validDecision(b, b.entry_usd, b.policy) ||
              b.address !== s.address ||
              !b.source.trim() ||
              !b.sample.source.trim() ||
              b.sample.observed_at !== b.observed_at ||
              (b.minimum_cost === null
                ? b.status !== "insufficient_evidence"
                : exact(b.minimum_cost) === 0n ||
                  (b.status === "observed_fit" && exact(b.minimum_cost) > exact(b.entry_usd))) ||
              !b.reason.trim() ||
              instant(b.observed_at) === undefined)
        )
      )
    }) ||
    (previous &&
      (previous.drafts.some((d) => !followsDraft(d, drafts.get(d.id))) ||
        previous.selections.some((s) => !follows(s, selections.get(key(s))))))
  ) {
    throw new ReadError("Workspace identities, evidence or revisions could not be verified.")
  }
  checkEvidence(client, data, previous)
  return data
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
    const data = (await callWorkspace({ ...policy(signal) })).data
    signal.throwIfAborted()
    reads.set(data, {
      number,
      validate: () => {
        checkSnapshot(client, data, client.getQueryData<ResearchWorkspace>(queryKey))
        // An intervening timeout or failed retry must not release a disputed revision.
        disputed.delete(client)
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
// Do not accept a pre-suspension response as evidence for the returning editor.
// Background refreshes in an uninterrupted tab stay non-blocking.
export function useWorkspaceReturn(protectedView: boolean) {
  const client = useQueryClient()
  const [state, setState] = useState<"ready" | "checking" | Error>("ready")
  const epoch = useRef(0)
  const pending = useRef(false)
  const away = useRef(false)
  const check = useCallback(() => {
    if (pending.current || document.hidden) return
    const generation = epoch.current
    pending.current = true
    away.current = false
    setState("checking")
    void readBack(client).then(
      () => finish("ready"),
      () => finish(new ReadError("Workspace access could not be verified. Your review is hidden."))
    )
    function finish(next: typeof state) {
      if (epoch.current !== generation) return
      pending.current = false
      setState(next)
    }
  }, [client])
  useLayoutEffect(() => {
    function suspend() {
      if (away.current) return
      away.current = true
      ++epoch.current
      pending.current = false
      setState("checking")
      void client.cancelQueries({ queryKey })
    }
    function visibility() {
      if (document.hidden) suspend()
      else if (away.current) check()
    }
    function restore(event: PageTransitionEvent) {
      if (event.persisted && !pending.current) check()
    }
    function reconnect() {
      if (protectedView) check()
    }
    window.addEventListener("pagehide", suspend)
    window.addEventListener("pageshow", restore)
    window.addEventListener("visibilitychange", visibility, true)
    window.addEventListener("online", reconnect, true)
    return () => {
      window.removeEventListener("pagehide", suspend)
      window.removeEventListener("pageshow", restore)
      window.removeEventListener("visibilitychange", visibility, true)
      window.removeEventListener("online", reconnect, true)
    }
  }, [client, protectedView, check])
  return { state, check }
}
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
function publishReceipt(
  client: QueryClient,
  apply: (current: ResearchWorkspace) => ResearchWorkspace
) {
  // A manual cache write clears the query error. Only a verified full read can
  // restore trust in the other records. Both callers already reconcile on failure.
  const state = client.getQueryState(workspaceQuery.queryKey)
  if (state?.status !== "success" || !state.data)
    throw new ReadError("Workspace needs a verified read.")
  const data = checkSnapshot(client, apply(state.data), state.data)
  return client.setQueryData(workspaceQuery.queryKey, data)!
}
export function publishPreferences(client: QueryClient, value: Defaults) {
  const data = publishReceipt(client, (current) => ({
    ...current,
    period: value.period,
    preferences: value.preferences,
    revision: value.revision,
  }))
  return { period: data.period, preferences: data.preferences, revision: data.revision }
}
export function publishDraft(client: QueryClient, draft: Stored) {
  const data = publishReceipt(client, (current) => ({
    ...current,
    drafts: [draft, ...current.drafts.filter((d) => d.id !== draft.id)],
  }))
  return data.drafts.find((d) => d.id === draft.id)
}

export function displayPreferences({ period, preferences }: ResearchWorkspace) {
  const supported = validZone(preferences.time_zone)
  return {
    period,
    appearance: preferences.appearance,
    tableSpacing: preferences.table_spacing,
    zone: supported ? preferences.time_zone : "UTC",
    unsupportedZone: supported ? undefined : preferences.time_zone,
  }
}
