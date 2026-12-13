import { useLayoutEffect, useRef } from "react"
import { replaceEqualDeep, type QueryClient } from "@tanstack/react-query"
import { instant } from "@/domain/instant"
import { ReadError } from "@/platform/transport/read"

type Workspace = import("@/generated/workspace.cjs").Result
type Standing = import("@/generated/exploreWallet.cjs").Result
type Assessment = import("@/generated/researchShortlist.cjs").Result
type Selection = Workspace["selections"][number]
type Live = Standing | Assessment
type Check = (workspace: Workspace, include: (value: Live) => void) => void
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

export const identical = (a: unknown, b: unknown) => replaceEqualDeep(a, b) === a
// Compare the entire versioned value. The only representation change we
// accept for immutable timestamps is an equivalent instant.
export function observation<T extends { observed_at: string }>(value: T | undefined) {
  if (!value) return
  return {
    ...value,
    observed_at: instant(value.observed_at),
    ...("provider_at" in value && typeof value.provider_at === "string"
      ? { provider_at: instant(value.provider_at) }
      : {}),
    ...("stats_observed_at" in value && typeof value.stats_observed_at === "string"
      ? { stats_observed_at: instant(value.stats_observed_at) }
      : {}),
    ...("standing_observed_at" in value && typeof value.standing_observed_at === "string"
      ? { standing_observed_at: instant(value.standing_observed_at) }
      : {}),
  }
}

// Compare the producer's retained fields for every encounter. Only two
// live receipts can also be compared on trade, book and illustration detail.
export function checkEvidence(
  client: QueryClient,
  workspace: Workspace,
  previous?: Workspace,
  incoming?: Live
) {
  const seen = new Map<string, { summary: object; detail?: object }>()
  function bind(id: string | undefined, summary: object, detail?: object) {
    if (!id) return
    const known = seen.get(id)
    if (
      known &&
      (!identical(known.summary, summary) ||
        (known.detail && detail && !identical(known.detail, detail)))
    ) {
      const subject = !incoming
        ? "the saved workspace"
        : "results" in incoming
          ? "this assessment"
          : "this standing"
      throw new ReadError(
        "An observation conflicts with " + subject + ". Check the evidence again."
      )
    }
    if (!known || detail) seen.set(id, { summary, detail })
  }
  function standing(family: Selection["family"], value: Selection["evidence"]) {
    bind(value.observation_id, {
      kind: "standing",
      family,
      evidence: observation({ ...value, family, provider_at: value.provider_at ?? null }),
    })
  }
  function budget(address: string, value: Selection["budget_review"], detail?: object) {
    if (value)
      bind(value.observation_id, { kind: "budget", address, decision: observation(value) }, detail)
  }
  function saved(s: Selection) {
    standing(s.family, s.evidence)
    budget(s.address, s.first_budget_review)
    budget(s.address, s.budget_review)
  }
  function include(data: Live) {
    if ("rows" in data) {
      if (!data.observation_id) return
      const {
        family,
        address,
        category,
        period,
        sort,
        definitions,
        source,
        observed_at,
        provider_at,
        stale,
        rows,
        observation_id,
      } = data
      const row = rows[0] ?? { address, name: address, pnl: null, volume: null, rank: null }
      standing(family, {
        ...row,
        observation_id,
        period,
        category,
        sort,
        definitions,
        source,
        observed_at,
        provider_at,
        stale,
        standing_available: !!rows.length,
        standing_stale: stale,
        standing_observed_at: observed_at,
        standing_scope: { family, category: category ?? null, metric: "pnl_rank" },
      })
      return
    }
    const { budget_usd, entry_usd, policy } = data
    for (const { address, observation_id, status, reason, sample, entry_quote } of data.results) {
      if (!observation_id || !sample) continue
      const { source, observed_at, market, book } = sample
      budget(
        address,
        {
          observation_id,
          status,
          reason,
          source,
          observed_at,
          budget_usd,
          entry_usd,
          policy,
          market: market ?? null,
          minimum_cost: book?.minimum_cost ?? null,
        },
        {
          ...sample,
          observed_at: instant(observed_at),
          trade_at: instant(sample.trade_at),
          book: book && { ...book, at: instant(book.at) },
          quote: entry_quote && { ...entry_quote, source_at: instant(entry_quote.source_at) },
        }
      )
    }
  }
  previous?.selections.forEach(saved)
  workspace.selections.forEach(saved)
  for (const check of checks.get(client) ?? []) check(workspace, include)
  if (incoming) include(incoming)
}

// Bind the last verified observation synchronously, before React publishes
// it. An overlapping response can arrive before the next layout effect.
export function useReviewedEvidence(client: QueryClient, pending: Live[]) {
  const latest = useRef<Live | undefined>(undefined)
  useWorkspaceEvidence(client, (_, include) => {
    if (latest.current) include(latest.current)
    for (const item of pending) if (item !== latest.current) include(item)
  })
  return (value: Live, workspace: Workspace) => {
    checkEvidence(client, workspace, undefined, value)
    latest.current = value
  }
}
