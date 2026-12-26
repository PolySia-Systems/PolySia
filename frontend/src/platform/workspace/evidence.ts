import { useLayoutEffect, useRef } from "react"
import { identical } from "@/platform/transport/values"
import type { QueryClient } from "@tanstack/react-query"
import { observation } from "@/domain/observation"
import { ReadError } from "@/platform/transport/client"

type Workspace = import("@/generated/api/types.gen").WorkspaceResponse
type Standing = import("@/generated/api/types.gen").ExploreWalletResponse
type Assessment = import("@/generated/api/types.gen").ResearchShortlistResponse
type Selection = Workspace["selections"][number]
// This compares a validated receipt with a real Workspace read. A later edit
// can change visibility, but cannot move the selection or rename its source.
export function coversSelection(
  saved: Selection | undefined,
  receipt: import("@/generated/api/types.gen").SelectionReceipt
) {
  return (
    !!saved &&
    saved.family === receipt.family &&
    saved.address === receipt.address &&
    saved.name === receipt.name &&
    (saved.revision > receipt.revision ||
      (saved.revision === receipt.revision && saved.visible === receipt.visible))
  )
}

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

// Bind each observation to a single immutable projection across live and saved reads.
export function checkEvidence(
  client: QueryClient,
  workspace: Workspace,
  previous?: Workspace,
  incoming?: Live
) {
  const seen = new Map<string, { summary: object }>()
  function bind(id: string | undefined, summary: object) {
    if (!id) return
    const known = seen.get(id)
    if (known && !identical(known.summary, summary)) {
      const subject = !incoming
        ? "the saved workspace"
        : "results" in incoming
          ? "this assessment"
          : "this standing"
      throw new ReadError(
        "An observation conflicts with " + subject + ". Check the evidence again."
      )
    }
    if (!known) seen.set(id, { summary })
  }
  function standing(family: Selection["family"], value: Selection["evidence"]) {
    bind(value.observation_id, {
      kind: "standing",
      family,
      evidence: observation({ ...value, family }),
    })
  }
  function budget(address: string, value: Selection["budget_review"]) {
    if (value) bind(value.observation_id, { kind: "budget", address, decision: observation(value) })
  }
  function saved(s: Selection) {
    standing(s.family, s.evidence)
    budget(s.address, s.first_budget_review)
    budget(s.address, s.budget_review)
  }
  function include(data: Live) {
    if ("rows" in data) {
      if (data.projection) standing(data.family, data.projection)
      return
    }
    for (const { address, projection } of data.results) {
      if (projection) budget(address, projection)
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
