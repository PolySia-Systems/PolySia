import { useState } from "react"
import { useQueryClient } from "@tanstack/react-query"
import { readBack } from "@/platform/workspace/query"
import { refused, useAction } from "@/platform/workspace/action"
import { activate, describe, inspectActivation, type Saved } from "../data/requests"
import { edit } from "@/domain/strategy"

type Intent = {
  saved: Saved
  review: string
  preview?: Awaited<ReturnType<typeof describe>>["live"]
  existingWallet?: string
}
type Stage =
  | { kind: "live"; intent: Intent }
  | { kind: "review"; intent: Intent }
  | { kind: "checking" | "unknown"; intent: Intent; id?: string }
  | {
      kind: "found"
      intent: Intent
      report: Awaited<ReturnType<typeof inspectActivation>>
      interrupted: boolean
    }

export function useActivation() {
  const client = useQueryClient()
  const [stage, set] = useState<Stage>()
  const [funding, selectFunding] = useState<string>()
  const prepare = useAction(async ({ saved, live }: { saved: Saved; live: boolean }) => {
    const proposal = await describe(edit(saved))
    if (!proposal.activation_review || proposal.terms_id !== saved.terms_id)
      throw new Error("Terms changed. Refresh the saved draft and review it again.")
    if (
      live &&
      (!proposal.live ||
        proposal.live.authorized_debit !== "0" ||
        proposal.live.mode !== "live" ||
        (proposal.live.decision === "disabled") !== (proposal.live.account === null) ||
        proposal.live.terms_id !== saved.terms_id ||
        proposal.live.draft !== saved.id ||
        proposal.live.revision !== saved.revision)
    )
      throw new Error("Live review unavailable. No action was sent.")
    set({
      kind: live ? "live" : "review",
      intent: {
        saved,
        review: proposal.activation_review,
        preview: live ? proposal.live : undefined,
        existingWallet:
          live && proposal.live?.decision === "review_existing"
            ? (proposal.live.account ?? undefined)
            : undefined,
      },
    })
  })
  const commit = useAction(async (step: Stage) => {
    const { intent } = step
    const saved = intent.saved
    let id = "id" in step ? step.id : undefined
    const send = step.kind === "review"
    set({ kind: "checking", intent, id })
    if (send) {
      try {
        id = await activate(saved, intent.review)
      } catch (error) {
        if (refused(error)) {
          set(undefined)
          throw error
        }
      }
    }
    try {
      const current = await readBack(client)
      const links = current.linked_runs.filter(
        (link) =>
          link.draft_id === saved.id &&
          link.draft_revision === saved.revision &&
          link.source === "public"
      )
      const link = links[0]
      if (
        links.length !== 1 ||
        (id && link.run_id !== id) ||
        link.address !== saved.address ||
        link.name !== saved.name
      )
        throw new Error()
      const report = await inspectActivation(saved, link.run_id)
      if (report.config.start_ms !== link.start_ms) throw new Error()
      set({ kind: "found", intent, report, interrupted: !send || !id })
    } catch {
      set({ kind: "unknown", intent, id })
    }
  })
  return {
    stage,
    funding,
    selectFunding,
    busy: prepare.isPending || commit.isPending,
    error: prepare.error ?? commit.error,
    review: (saved: Saved, live = false) => {
      selectFunding(undefined)
      commit.clear()
      return prepare.run({ saved, live })
    },
    tryShadow: () => {
      if (stage?.kind === "live") set({ kind: "review", intent: stage.intent })
    },
    proceed: () =>
      stage && (stage.kind === "review" || stage.kind === "unknown") && commit.run(stage),
    close: () => set(undefined),
  }
}
export type Activation = ReturnType<typeof useActivation>
