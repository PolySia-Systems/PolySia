import { useQuery, useQueryClient } from "@tanstack/react-query"
import { useState } from "react"
import { workspaceQuery, readBack, useWorkspaceEvidence } from "@/platform/workspace/query"
import { useAction, refused, useProtect } from "@/platform/workspace/action"
import { inspect, saveObservation, associated, type Observation } from "../data/standing"
import type { Scope } from "../model/scope"
import type { Target } from "@/domain/target"
const identity = ({ family, period, category }: Scope | Observation, address: string) =>
  JSON.stringify([family, category, period, address])
type Pending = { data: Observation; conflict: boolean; retry?: boolean }
export function useStanding(scope: Scope, build?: (intent: Target) => void) {
  const client = useQueryClient()
  const records = useQuery({ ...workspaceQuery, select: (w) => w.selections })
  const [receipt, setReceipt] = useState<Observation>()
  const [inspected, setInspected] = useState("")
  const [pending, setPending] = useState<Pending[]>([])
  const [status, setStatus] = useState<{ key: string; text: string }>()
  useWorkspaceEvidence(client, ({ selections: rows }) => {
    if (receipt) associated(receipt, rows)
    for (const entry of pending) if (entry.data !== receipt) associated(entry.data, rows)
  })
  const capture = useAction(async (args: Parameters<typeof inspect>[0]) => {
    const verified = await inspect(args)
    associated(verified, client.getQueryData(workspaceQuery.queryKey)?.selections ?? [])
    return verified
  })
  const save = useAction(async ({ data, conflict, check }: Pending & { check: boolean }) => {
    const key = identity(data, data.address)
    let response
    if (!check)
      try {
        response = await saveObservation(data)
      } catch (error) {
        if (refused(error)) {
          if (!(error instanceof Error && "status" in error && error.status === 409)) throw error
          conflict = true
        }
      }
    const without = (list: Pending[]) =>
      list.filter((p) => p.data.address !== data.address || p.data.family !== data.family)
    setPending((old) => [...without(old), { data, conflict }])
    const snapshot = await readBack(client)
    const durable = snapshot.selections.find(
      (r) => r.family === data.family && r.address === data.address
    )
    if (!durable && !conflict) {
      if (!response) setPending((old) => [...without(old), { data, conflict, retry: true }])
      return
    }
    if (
      response &&
      (!durable ||
        durable.revision < response.revision ||
        durable.name !== response.name ||
        (durable.revision === response.revision && durable.visible !== response.visible))
    )
      throw new Error("Check saved research again.")
    const same = durable && associated(data, snapshot.selections)
    setPending(without)
    setStatus({
      key,
      text:
        (conflict ? "Standing changed or expired. Refresh before saving. " : "") +
        (durable
          ? same
            ? response
              ? "Saved research verified in the workspace."
              : "Matching saved standing found. Request attribution unknown."
            : "This wallet was already saved. Its first standing is unchanged."
          : "No bookmark found."),
    })
  })
  const busy = capture.isPending || save.isPending
  useProtect(save.isPending || !!pending.length)
  const standing = receipt && identity(receipt, receipt.address) === inspected ? receipt : undefined
  const current = (address: string) => identity(scope, address) === inspected
  const unresolved = (address: string) =>
    pending.find((p) => p.data.address === address && p.data.family === scope.family)
  const existing = (address: string, family = scope.family) =>
    records.data?.find((s) => s.family === family && s.address === address)
  return {
    busy,
    pending,
    unresolved,
    current,
    standing,
    existing,
    scope,
    status: status?.key === inspected ? status.text : "",
    check: (item: Pending) => save.run({ ...item, check: true }),
    retry: (item: Pending) =>
      item.retry &&
      !item.conflict &&
      !records.data?.some(
        (r) => r.family === item.data.family && r.address === item.data.address
      ) &&
      save.run({ ...item, check: false }),
    saveError: save.error,
    error: capture.error,
    async review(address: string) {
      if (busy) return
      save.clear()
      setInspected(identity(scope, address))
      setStatus(undefined)
      const data = await capture.run({ scope, address })
      if (data) setReceipt(data)
    },
    assess:
      build &&
      standing &&
      current(standing.address) &&
      standing.family === "predictions" &&
      !standing.stale &&
      !capture.error
        ? () => {
            const { address, source, observed_at, category, period, sort, stale, provider_at } =
              standing
            build({
              origin: "Wallet standing",
              picks: [
                {
                  address,
                  source,
                  observed_at,
                  category: category ?? null,
                  period,
                  sort,
                  stale,
                  provider_at,
                },
              ],
            })
          }
        : undefined,
    save: () =>
      standing &&
      current(standing.address) &&
      !busy &&
      !capture.error &&
      !existing(standing.address) &&
      !unresolved(standing.address) &&
      save.run({ data: standing, conflict: false, check: false }),
  }
}
export type Standing = ReturnType<typeof useStanding>
