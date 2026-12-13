import { useState } from "react"
import { useQueryClient } from "@tanstack/react-query"
import { readBack } from "@/platform/workspace/query"
import { useAction, useProtect, refused } from "@/platform/workspace/action"
import { attachBudget, checkDecision, type BudgetInput } from "../data/budget"
type Pending = { value: BudgetInput; conflict: boolean }
export function useDecision() {
  const client = useQueryClient()
  const [pending, setPending] = useState<Pending[]>([])
  const [status, setStatus] = useState<{ value: BudgetInput; message: string }>()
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
      const same = checkDecision(value, item)
      if (!same && !conflict && item.revision <= revision) return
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
    status,
    blocked,
    busy: action.isPending,
    error: action.error,
    check: (record: Pending) => action.run({ ...record, check: true }),
    save: (value: BudgetInput) =>
      !blocked(value.address) && action.run({ value, conflict: false, check: false }),
  }
}
