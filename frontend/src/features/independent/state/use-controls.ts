import { useState } from "react"
import { useQuery, useQueryClient } from "@tanstack/react-query"
import { readers } from "@/platform/workspace/readers"
import { refused, useAction } from "@/platform/workspace/action"
import { change, type Control } from "../data/control"
import type { Report } from "./use-report"

export type Run = Extract<Report, { state: unknown }>
export function useControls(run: Run) {
  const client = useQueryClient()
  const [review, setReview] = useState<{ action: Control; version: string }>()
  const slots = useQuery({ ...readers, enabled: !!review })
  const [outcome, setOutcome] = useState("")
  const submit = useAction(async (action: Control) => {
    const target = run.run
    setReview(undefined)
    setOutcome("Checking the result…")
    let message = ""
    try {
      const data = await change({ action, run })
      message =
        (data.outcome === "committed" ? "Change committed." : "Already in that state.") +
        (!data.current
          ? " No snapshot in receipt."
          : data.current.control_version !== data.control_version
            ? " A later control is visible."
            : "")
    } catch (error) {
      message =
        refused(error) && error instanceof Error
          ? error.message
          : "Reply interrupted. The current state alone cannot identify this request."
    }
    await Promise.all([
      client.invalidateQueries({ queryKey: ["runExport", target] }),
      client.invalidateQueries({ queryKey: ["runs"] }),
      client.invalidateQueries({ queryKey: readers.queryKey }),
    ])
    const check = client.getQueryState<Run>(["runExport", target, undefined])
    setOutcome(
      message +
        (check?.status === "success"
          ? " Check the latest entry and monitoring status."
          : " Current state unknown. Refresh before continuing.")
    )
  })
  return {
    review,
    slots,
    submit,
    outcome,
    open: (action: Control) => {
      submit.clear()
      setReview({ action, version: run.control_version })
    },
    close: () => setReview(undefined),
  }
}
