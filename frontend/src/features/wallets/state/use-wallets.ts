import { useQuery, useQueryClient } from "@tanstack/react-query"
import { coverage, inScope } from "../data/coverage"
import { useMemo, useState } from "react"
import { useAction, refused, useProtect, usePublicText } from "@/platform/workspace/action"
import { workspaceQuery } from "@/platform/workspace/query"
import { outstanding } from "@/platform/workspace/connections"
import * as api from "../data/wallets"
import { usePage, type Browse } from "@/platform/workspace/paging"
export type { Wallet } from "../data/wallets"

export function useOrderAttention() {
  return useQuery({
    queryKey: ["account-section", "attention"],
    queryFn: ({ signal }) => outstanding(signal),
    retry: false,
    gcTime: 0,
    refetchOnWindowFocus: "always",
    refetchOnReconnect: "always",
  })
}

type OpenWatch = {
  edit: api.Edit
  message: string
  checking: boolean
  retry: boolean
}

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
  // A page change changes the query key. Retain the last verified observation
  // only while the whole watch directory still matches its evidence.
  const [previous, remember] = useState<ReturnType<typeof coverage>>()
  const candidate = totals.data ?? previous
  const reading = useMemo(
    () => (records.data && candidate && inScope(records.data, candidate) ? candidate : undefined),
    [records.data, candidate]
  )
  if (reading !== previous) remember(reading)
  const check = useAction(api.resolve)
  const [notice, set] = useState("")
  const [pending, hold] = useState<OpenWatch[]>([])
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
  const blocked = (address: string) => pending.some((r) => r.edit.input.address === address)
  function canRetry(record: OpenWatch) {
    if (!record.retry || records.error || !records.data || records.isFetching) return false
    const { input } = record.edit
    const row = records.data.find((r) => r.address === input.address || r.id === input.id)
    return "revision" in input
      ? row?.id === input.id && row.address === input.address && row.revision === input.revision
      : !row
  }
  useProtect(pending.length > 0 || Object.keys(edits).length > 0)
  const save = useAction(
    async ({ edit, action }: { edit: api.Edit; action: "send" | "check" | "retry" }) => {
      const { input } = edit
      const prior = pending.find((r) => r.edit.input.address === input.address)
      if (
        action === "send"
          ? !!prior
          : prior?.edit !== edit || prior.checking || (action === "retry" && !canRetry(prior))
      )
        return

      function update(message: string, checking = false, retry = false) {
        hold((before) => [
          ...before.filter((r) => r.edit !== edit),
          { edit, message, checking, retry },
        ])
      }
      function finish(message: string) {
        hold((before) => before.filter((r) => r.edit !== edit))
        set(message)
      }

      let proof = action === "check" ? "Earlier request unconfirmed." : "Reply interrupted."
      set("")
      update("Checking watch…", true)
      if (action !== "check") {
        try {
          proof = await api.commit(edit)
        } catch (e) {
          if (refused(e)) {
            if (action === "send") {
              finish(input.id + " · " + (e instanceof Error ? e.message : "Watch request refused."))
              void records.refetch()
              return
            }
            proof = "Retry refused. The earlier request is unconfirmed."
          }
        }
      }
      let rows: api.Wallet[]
      try {
        // Wait out any older read. Never cancel another watch's verification.
        const refresh = () => client.fetchQuery({ ...directory, staleTime: 0 })
        if (client.isFetching({ queryKey: directory.queryKey }))
          await refresh().catch(() => undefined)
        rows = await refresh()
      } catch {
        update(proof + " Readback unavailable. Reconnect and check this watch.")
        return
      }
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
        finish(
          proof +
            " " +
            input.id +
            (current ? " · revision " + current.revision + " verified." : " is absent.") +
            (replacement ? " A separate watch now exists at this address." : "")
        )
      } else if (
        replacement ||
        (current &&
          (current.address !== input.address ||
            !("revision" in input) ||
            current.revision > input.revision)) ||
        (!current && "revision" in input)
      ) {
        finish(
          proof +
            " " +
            input.id +
            " · The earlier effect cannot be attributed. Review the current watch list."
        )
      } else {
        const retry = "revision" in input ? current?.revision === input.revision : !current
        update(proof + " Outcome unknown. The earlier request may still complete.", false, retry)
      }
    },
    ({ edit }) => edit.input.address
  )
  return {
    edits,
    text: usePublicText(),
    discard,
    rename,
    records,
    check,
    page,
    setPage,
    totals,
    reading,
    save,
    blocked,
    canRetry,
    pending,
    notice,
    research,
  }
}
export function useView(wallet: api.Wallet, browse: Browse, visit: string) {
  const paging = usePage(browse, visit)
  const { cursor } = paging
  const view = useQuery({
    queryKey: ["watch", wallet.id, wallet.address, wallet.revision],
    queryFn: ({ signal }) => api.view(wallet, signal),
    retry: false,
    staleTime: 30000,
    refetchInterval: 60000,
  })
  const page = useQuery({
    queryKey: ["watchPositions", wallet.id, wallet.address, wallet.revision, paging.trail],
    queryFn: ({ signal }) => api.positions(wallet, paging.trail, signal),
    enabled: !!cursor,
    retry: false,
  })
  // The endpoint reports these two observations independently. A temporary
  // failure cannot replace the other half or renew its observation time.
  const valuation = view.data?.portfolio
  const [lastValue, keepValue] = useState<typeof valuation>()
  const valueMissing = valuation && "unavailable" in valuation
  const portfolio = valueMissing && valuation.temporary && !view.error ? lastValue : undefined
  const verified = valueMissing ? portfolio : valuation
  if (verified !== lastValue) keepValue(verified)

  const current = cursor ? page.data : view.data?.positions
  const [last, keep] = useState<{ page: number; data: typeof current }>()
  const positionsMissing = current && "unavailable" in current
  if (current && !positionsMissing && (last?.data !== current || last.page !== paging.page))
    keep({ page: paging.page, data: current })
  if (last && positionsMissing && (!current.temporary || view.error)) keep(undefined)
  const retained =
    (!current && page.error) ||
    (positionsMissing && current.temporary && !view.error && last?.page === paging.page)
  return {
    view,
    page,
    paging,
    current,
    priorPositions: retained ? last : undefined,
    priorValue: portfolio,
  }
}
