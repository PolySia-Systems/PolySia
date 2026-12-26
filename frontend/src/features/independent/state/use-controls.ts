import { useControlResult, type ControlActivity } from "@/platform/workspace/control-activity"
import { useState } from "react"
import { useQuery, useQueryClient } from "@tanstack/react-query"
import { runExportPrefix, runsPrefix } from "@/platform/workspace/independent"
import { readers } from "@/platform/workspace/readers"
import { refused, useAction } from "@/platform/workspace/action"
import { change, type Control } from "../data/control"
import type { Report } from "./use-report"

export { useControlActivity, type ControlActivity } from "@/platform/workspace/control-activity"
export type Run = Extract<Report, { state: unknown }>
export function useControls(run: Run, activity: ControlActivity, blocked: boolean) {
  const client = useQueryClient()
  const [review, setReview] = useState<{ action: Control; version: string }>()
  const slots = useQuery({ ...readers, enabled: !!review })
  const current = useControlResult(activity, run.run, blocked)
  const submit = useAction(async (action: Control) => {
    const target = run.run
    setReview(undefined)
    const finish = activity.begin(target, action)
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
      client.invalidateQueries({ queryKey: runExportPrefix(target) }),
      client.invalidateQueries({ queryKey: runsPrefix }),
      client.invalidateQueries({ queryKey: readers.queryKey }),
    ])
    finish(message + " Check the latest entry and monitoring status.")
  })
  return {
    review,
    slots,
    submit,
    current,
    open: (action: Control) => {
      submit.clear()
      setReview({ action, version: run.control_version })
    },
    close: () => setReview(undefined),
  }
}
