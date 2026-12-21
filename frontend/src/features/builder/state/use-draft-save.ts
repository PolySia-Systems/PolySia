import { useState } from "react"
import { useQueryClient } from "@tanstack/react-query"
import { useWorkspaceEvidence } from "@/platform/workspace/evidence"
import { readBack, publishDraft } from "@/platform/workspace/query"
import { refused, useAction, useProtect } from "@/platform/workspace/action"
import { sameDraftInput, type Draft } from "@/domain/strategy"
import { save, confirmed, receipt, type Proposal, type Saved } from "../data/requests"

type OpenSave = { intent: Proposal; conflict: boolean; message: string }
export function useDraftSave(
  input: Draft,
  drafts: Saved[] | undefined,
  reviewed: Proposal | undefined,
  invalidate: (intent: Proposal) => void,
  accept: (saved: Saved, message: string) => void
) {
  const client = useQueryClient()
  const [open, setOpen] = useState<OpenSave[]>([])
  const [resolution, setResolution] = useState<{
    intent: Proposal
    message: string
    matched: boolean
  }>()
  useWorkspaceEvidence(client, ({ drafts }) => {
    function verify(intent: Proposal) {
      const value = drafts.find((d) => d.id === intent.input.id)
      if (value) confirmed(intent, value)
    }
    if (reviewed) verify(reviewed)
    for (const { intent } of open) if (intent !== reviewed) verify(intent)
  })
  const action = useAction(
    async ({
      intent,
      check,
      conflict = false,
    }: {
      intent: Proposal
      check: boolean
      conflict?: boolean
    }) => {
      const requested = intent.input
      const { id, revision } = requested
      function pending(message: string) {
        setOpen((old) => [
          ...old.filter((r) => r.intent.input.id !== id),
          { intent, conflict, message },
        ])
      }
      function resolve(value?: Saved, message = "", readback = true) {
        setOpen((old) => old.filter((r) => r.intent.input.id !== id))
        const current = sameDraftInput(input, requested)
        if (readback) {
          const later = !current && input.id === id ? " Your later changes are unsaved." : ""
          setResolution({ intent, matched: !!value, message: message + later })
        }
        if (value && current) accept(value, readback ? "" : message)
      }
      setResolution(undefined)
      if (!check) {
        try {
          const saved = await save(intent)
          const published = publishDraft(client, saved)
          if (published) {
            resolve(published, "Inactive draft saved. This save started no run.", false)
            return
          }
        } catch (error) {
          if (refused(error)) {
            if (error instanceof Error && "reason" in error && error.reason === "preview_changed") {
              invalidate(intent)
              if (revision) await readBack(client).catch(() => undefined)
              throw error
            }
            if (!(error instanceof Error && "status" in error && error.status === 409)) throw error
            if (revision) {
              invalidate(intent)
              await readBack(client).catch(() => undefined)
              throw error
            }
            conflict = true
          }
        }
      }
      const prefix = conflict ? "Revision conflict. " : "Save reply unverified. "
      pending("Checking saved draft…")
      try {
        const snapshot = await readBack(client)
        const value = snapshot.drafts.find((d) => d.id === id)
        if (value && confirmed(intent, value)) {
          resolve(
            value,
            prefix +
              "Readback found the exact inactive draft. The request that produced it cannot be identified. No retry needed."
          )
        } else if (value && value.revision > revision) {
          const proof = await receipt(id, revision + 1)
          if (
            proof &&
            proof.reference === intent.save_reference &&
            proof.terms_id === intent.terms_id
          ) {
            resolve(
              undefined,
              prefix +
                "Save recorded at " +
                proof.recorded_at +
                " for revision " +
                proof.revision +
                ". " +
                (proof.same_lifetime ? "" : "Historical before restore. ") +
                "Revision " +
                value.revision +
                " is now saved. Your edit remains here. Review it before another change."
            )
          } else if (proof && proof.reference !== intent.save_reference) {
            resolve(
              undefined,
              prefix +
                "A different revision is saved. Review the saved version before another edit."
            )
          } else
            pending(prefix + "Save evidence unavailable or inconsistent. Check this draft again.")
        } else if (conflict) {
          pending(
            "Revision conflict. No matching revision could be verified. Check the current record again."
          )
        } else {
          pending(
            "No matching change yet. The first request may still complete. Keep this tab open and check again."
          )
        }
      } catch {
        pending(prefix + "Readback unavailable. Reconnect and check this draft again.")
      }
    }
  )
  const affects = (value: Draft) =>
    open.some(
      ({ intent }) =>
        intent.input.id === value.id ||
        (!value.revision &&
          !intent.input.revision &&
          sameDraftInput({ ...value, id: intent.input.id }, intent.input))
    )
  useProtect(!!open.length || action.isPending)
  return {
    open,
    resolution,
    affects,
    saving: action.isPending,
    error: action.error,
    clear: () => {
      action.clear()
      setResolution(undefined)
    },
    submit: (intent: Proposal) =>
      drafts && !affects(intent.input) && action.run({ intent, check: false }),
    recheck: ({ intent, conflict }: OpenSave) => action.run({ intent, check: true, conflict }),
  }
}
