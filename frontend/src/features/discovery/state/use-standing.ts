import { researchPick } from "@/domain/target"
import { useQuery, useQueryClient } from "@tanstack/react-query"
import { useState } from "react"
import { useReviewedEvidence } from "@/platform/workspace/evidence"
import { workspaceQuery, readBack } from "@/platform/workspace/query"
import { useAction, readbackConflict, useProtect } from "@/platform/workspace/action"
import { inspect, saveObservation, matchesObservation, type Observation } from "../data/standing"
import type { Scope } from "../model/scope"
import type { Board } from "../model/markets"
import type { Target } from "@/domain/target"
import type { Selection } from "./comparison"
const identity = ({ family, period, category }: Scope | Observation, address: string) =>
  JSON.stringify([family, category, period, address])
type Pending = { data: Observation; conflict: boolean; retry?: boolean }
export function useStanding(
  scope: Scope,
  build?: (intent: Target) => void,
  discovery?: Board["discovery"],
  picks: Selection["picks"] = []
) {
  const client = useQueryClient()
  const records = useQuery({ ...workspaceQuery, select: (w) => w.selections })
  // Keep only unsent text above the transient search sheet. A failed
  // workspace revalidation ends the authorized visit for this draft.
  const search = useState("")
  if (records.error && search[0]) search[1]("")
  const [receipt, setReceipt] = useState<Observation>()
  const [inspected, setInspected] = useState("")
  const [pending, setPending] = useState<Pending[]>([])
  const [compared, setCompared] = useState<Observation[]>([])
  const [status, setStatus] = useState<{ key: string; text: string }>()
  const verify = useReviewedEvidence(client, [...pending.map((p) => p.data), ...compared])
  const capture = useAction(async (args: Parameters<typeof inspect>[0]) => {
    const verified = await inspect(args)
    verify(verified, client.getQueryData(workspaceQuery.queryKey)!)
    return verified
  })
  const save = useAction(async ({ data, conflict, check }: Pending & { check: boolean }) => {
    const key = identity(data, data.address)
    let response
    if (!check)
      try {
        response = await saveObservation(data)
      } catch (error) {
        if (readbackConflict(error)) conflict = true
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
    const same = !!durable && matchesObservation(durable.evidence, data)
    if (!response && !conflict && !same) return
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
  const source = (address: string) =>
    picks.find((p) => p.row.address === address)?.board.discovery ?? discovery
  const frame = receipt && source(receipt.address)
  const origin = frame?.buyers.some((r) => r.address === receipt?.address)
    ? frame.revision
    : undefined
  const standing =
    receipt &&
    identity(receipt, receipt.address) === inspected &&
    receipt.projection?.discovery?.revision === origin
      ? receipt
      : undefined
  const current = (address: string) => identity(scope, address) === inspected
  const unresolved = (address: string) =>
    pending.find((p) => p.data.address === address && p.data.family === scope.family)
  const existing = (address: string, family = scope.family) =>
    records.data?.find((s) => s.family === family && s.address === address)
  return {
    search,
    busy,
    pending,
    unresolved,
    current,
    standing,
    compared,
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
      const data = await capture.run({ scope, address, discovery: source(address) })
      if (data) {
        setReceipt(data)
        const selected = (value: Observation) =>
          picks.some((p) => p.row.address === value.address && p.board.family === value.family)
        if (selected(data))
          setCompared((history) => [
            ...history.filter((v) => selected(v) && v.address !== address),
            data,
          ])
      }
    },
    assess:
      build &&
      standing &&
      current(standing.address) &&
      standing.family === "predictions" &&
      !standing.stale &&
      !capture.error
        ? () =>
            build({
              origin: "Wallet standing",
              publication: origin ? frame?.publication : undefined,
              picks: [researchPick(standing.address, standing)],
            })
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
