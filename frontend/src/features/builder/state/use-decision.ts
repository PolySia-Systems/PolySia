import { useState } from "react"
import { useQueryClient } from "@tanstack/react-query"
import type { Assessment } from "../data/requests"
import {
  readBack,
  useWorkspaceEvidence,
  workspaceQuery,
  type Selection,
} from "@/platform/workspace/query"
import { useAction, useProtect, refused } from "@/platform/workspace/action"
import { attachBudget, decisionState, type BudgetInput } from "../data/budget"
type Pending = { value: BudgetInput; conflict: boolean; retry?: boolean }
export function useDecision(reviewed?: Assessment) {
  const client = useQueryClient()
  const [pending, setPending] = useState<Pending[]>([])
  const [status, setStatus] = useState<{ value: BudgetInput; message: string }>()
  function verify(
    assessment: Assessment,
    records: Selection[] = client.getQueryData(workspaceQuery.queryKey)?.selections ?? []
  ) {
    if (
      assessment.results.some((r) => decisionState(assessment, r.address, records) === "conflict")
    )
      throw new Error("The saved decision conflicts with this assessment.")
  }
  useWorkspaceEvidence(client, ({ selections: records }) => {
    if (reviewed) verify(reviewed, records)
    for (const entry of pending)
      if (entry.value.assessment !== reviewed) verify(entry.value.assessment, records)
  })
  const action = useAction(
    async ({
      value,
      conflict,
      check,
    }: {
      value: BudgetInput
      conflict: boolean
      check: boolean
    }) => {
      const { address, revision } = value
      let receipt
      if (!check)
        try {
          receipt = await attachBudget(value)
        } catch (error) {
          if (refused(error)) {
            if (!(error instanceof Error && "status" in error && error.status === 409)) throw error
            conflict = true
          }
        }
      const without = (list: Pending[]) => list.filter((r) => r.value.address !== address)
      setPending((old) => [...without(old), { value, conflict }])
      const snapshot = await readBack(client)
      const item = snapshot.selections.find(
        (r) => r.address === address && r.family === "predictions"
      )
      if (
        !item ||
        (receipt &&
          (item.revision < receipt.revision ||
            item.name !== receipt.name ||
            (item.revision === receipt.revision && item.visible !== receipt.visible)))
      )
        throw new Error("Check the saved record again.")
      const match = decisionState(value.assessment, address, snapshot.selections)
      if (match === "conflict")
        throw new Error("The saved decision conflicts with this assessment.")
      const same = match === "latest"
      if (!same && !conflict && item.revision <= revision) {
        if (!receipt) setPending((old) => [...without(old), { value, conflict, retry: true }])
        return
      }
      setPending(without)
      setStatus({
        value,
        message:
          (conflict ? "Conflict or expired receipt. " : "") +
          (same
            ? (item.revision === revision ? "Unchanged. " : "") +
              "Matching decision on file · revision " +
              item.revision +
              (receipt ? "" : ". Request attribution unknown.")
            : "A different decision is on file. Review saved research before assessing again."),
      })
    }
  )
  useProtect(!!pending.length || action.isPending)
  const blocked = (address: string) => pending.some((p) => p.value.address === address)
  return {
    pending,
    verify,
    decisionState,
    status,
    blocked,
    busy: action.isPending,
    error: action.error,
    retry: (record: Pending) =>
      record.retry && !record.conflict && action.run({ ...record, check: false }),
    check: (record: Pending) => action.run({ ...record, check: true }),
    save: (value: BudgetInput) =>
      !blocked(value.address) && action.run({ value, conflict: false, check: false }),
  }
}
