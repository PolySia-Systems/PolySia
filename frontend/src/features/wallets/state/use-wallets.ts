import { useQuery, useQueryClient } from "@tanstack/react-query"
import { coverage, inScope } from "../data/coverage"
import { useMemo, useState } from "react"
import { useAction, refused, useProtect } from "@/platform/workspace/action"
import { workspaceQuery } from "@/platform/workspace/query"
import * as api from "../data/wallets"
export { useRules } from "@/platform/workspace/market"
export type { Wallet, Positions } from "../data/wallets"

const directory = {
  queryKey: ["watched"],
  queryFn: ({ signal }: { signal: AbortSignal }) => api.directory(signal),
  retry: false,
  staleTime: 15000,
}
export function useWallets(active: boolean) {
  const client = useQueryClient()
  const records = useQuery({
    ...directory,
    enabled: active,
    refetchOnWindowFocus: "always",
    refetchOnReconnect: "always",
  })
  const research = useQuery({ ...workspaceQuery, select: (w) => w.selections })
  const [page, setPage] = useState(0)
  const totals = useQuery({
    queryKey: ["overview", page],
    select: coverage,
    queryFn: ({ signal }) => api.overview(page, signal),
    enabled: active && page > 0,
    retry: false,
    staleTime: 15000,
    refetchInterval: 60000,
  })
  const reading = useMemo(
    () =>
      records.data && totals.data && inScope(records.data, totals.data) ? totals.data : undefined,
    [records.data, totals.data]
  )
  const check = useAction(api.resolve)
  const [notice, set] = useState("")
  const [pending, hold] = useState<api.Edit>()
  const [edits, setEdits] = useState<Record<string, { original: api.Wallet; label: string }>>({})
  function discard(id: string) {
    setEdits((before) => {
      if (!(id in before)) return before
      const next = { ...before }
      delete next[id]
      return next
    })
  }
  function rename(original: api.Wallet, label: string) {
    if (label === original.label) discard(original.id)
    else setEdits((before) => ({ ...before, [original.id]: { original, label } }))
  }
  useProtect(!!pending || Object.keys(edits).length > 0)
  const save = useAction(async (command?: api.Edit) => {
    const edit = command ?? pending
    if (!edit) return
    let proof = "Reply interrupted."
    const { input } = edit
    hold(edit)
    set("Checking watch " + input.id + "…")
    if (command) {
      try {
        proof = await api.commit(command)
      } catch (e) {
        if (refused(e)) {
          hold(undefined)
          set(e instanceof Error ? e.message : "Watch request refused.")
          void records.refetch()
          return
        }
      }
    }
    await client.cancelQueries({ queryKey: directory.queryKey })
    const rows = await client.fetchQuery({ ...directory, staleTime: 0 })
    void client.invalidateQueries({ queryKey: ["overview"] })
    const current = rows.find((w) => w.id === input.id)
    const replacement = rows.find((w) => w.address === input.address && w.id !== input.id)
    if (
      edit.kind === "remove"
        ? !current
        : current &&
          current.address === input.address &&
          current.label === input.label &&
          current.revision === ("revision" in input ? input.revision + 1 : 1)
    ) {
      if (edit.kind === "save" && "revision" in input) discard(input.id)
      set(
        proof +
          " " +
          input.id +
          (current ? " · revision " + current.revision + " verified." : " is absent.") +
          (replacement ? " A separate watch now exists at this address." : "")
      )
      hold(undefined)
    } else if (
      (current && "revision" in input && current.revision > input.revision) ||
      replacement
    ) {
      set(
        proof +
          " A newer or different watch exists. The earlier effect cannot be attributed. Review the current watch."
      )
      hold(undefined)
    } else
      set(proof + " Outcome unknown for " + input.id + ". Check the same watch before continuing.")
  })
  return {
    edits,
    discard,
    rename,
    records,
    check,
    page,
    setPage,
    totals,
    reading,
    save,
    pending,
    notice,
    research,
  }
}
export function useView(wallet: api.Wallet, cursor?: string) {
  const view = useQuery({
    queryKey: ["watch", wallet.id, wallet.address, wallet.revision],
    queryFn: ({ signal }) => api.view(wallet, signal),
    retry: false,
    staleTime: 30000,
    refetchInterval: 60000,
  })
  const page = useQuery({
    queryKey: ["watchPositions", wallet.id, wallet.address, cursor],
    queryFn: ({ signal }) => api.positions(wallet, cursor!, signal),
    enabled: !!cursor,
    retry: false,
  })
  return { view, page }
}
