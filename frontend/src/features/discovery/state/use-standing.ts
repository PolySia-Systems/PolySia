import { useQuery, useQueryClient } from "@tanstack/react-query"
import { useState } from "react"
import { workspaceQuery, readBack } from "@/platform/workspace/query"
import { useAction, refused } from "@/platform/workspace/action"
import { inspect, saveObservation, type Observation } from "../data/standing"
import type { Scope } from "../model/scope"
export function useStanding(scope: Scope) {
  const client = useQueryClient()
  const records = useQuery({ ...workspaceQuery, select: (w) => w.selections })
  const [receipt, setReceipt] = useState<{ key: string; standing: Observation }>()
  const [inspected, setInspected] = useState("")
  const [unknown, setUnknown] = useState<Observation>()
  const [status, setStatus] = useState("")
  const capture = useAction(inspect)
  const save = useAction(async (data: Observation) => {
    let interrupted = false
    try {
      await saveObservation(data)
    } catch (error) {
      if (refused(error)) throw error
      interrupted = true
    }
    setUnknown(data)
    setStatus(
      interrupted ? "Reply unverified. Checking saved research…" : "Checking saved research…"
    )
    await verify(data, interrupted)
  })
  async function verify(data: Observation, interrupted: boolean) {
    try {
      const snapshot = await readBack(client)
      const durable = snapshot.selections.find(
        (r) => r.family === data.family && r.address === data.address
      )
      if (!durable) {
        setStatus("Save unconfirmed. Read back this wallet before making another change.")
        return
      }
      setUnknown(undefined)
      setStatus(
        durable.evidence.observation_id === data.observation_id
          ? interrupted
            ? "The reply was unverified. Readback confirms the matching saved standing."
            : "Saved research verified in the workspace."
          : "This wallet was already saved. Its first standing is unchanged."
      )
    } catch {
      setStatus("Save unconfirmed. Reconnect and check saved research.")
    }
  }
  const check = useAction((data: Observation) => verify(data, true))
  const busy = capture.isPending || save.isPending || check.isPending
  const standing = receipt?.key === inspected ? receipt.standing : undefined
  const key = (address: string) =>
    JSON.stringify([scope.family, scope.category, scope.period, address])
  return {
    busy,
    unknown,
    status,
    check: () => unknown && check.run(unknown),
    saveError: save.error,
    checkError: check.error,
    current(address: string) {
      return inspected === key(address)
    },
    error: capture.error,
    standing,
    existing: (address: string) =>
      records.data?.find((s) => s.family === scope.family && s.address === address),
    async review(address: string) {
      if (busy || unknown) return
      save.clear()
      check.clear()
      setInspected(key(address))
      setStatus("")
      const data = await capture.run({ scope, address })
      if (data) setReceipt({ key: key(address), standing: data })
    },
    save: () => standing && !busy && !unknown && save.run(standing),
  }
}
export type Standing = ReturnType<typeof useStanding>
