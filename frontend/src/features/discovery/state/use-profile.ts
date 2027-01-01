export { useSaved } from "@/platform/workspace/use-record"
import { isWalletAddress } from "@/domain/wallet"
import { possibleSecret } from "@/platform/workspace/action"
export { usePublicText as useFilterText } from "@/platform/workspace/action"
import { usePage } from "@/platform/workspace/paging"
import { useQuery, useQueryClient } from "@tanstack/react-query"
import { useState, useSyncExternalStore } from "react"
import { searchProfiles, loadPanel, options, type PanelQuery } from "../data/profile"
import { instant } from "@/domain/instant"
import type { Market } from "../model/markets"
export type Panel = PanelQuery["panel"]

function lookup(input: string) {
  if (possibleSecret(input)) return
  const text = input.trim()
  const url =
    /^https:\/\/(?:www\.)?polymarket\.com\/(?:profile\/(0x[a-f0-9]{40})|@([a-z0-9._-]{2,80}))\/?$/i.exec(
      text
    )
  const value = url?.[1] ?? url?.[2] ?? text
  if (isWalletAddress(value)) return { address: value.toLowerCase() }
  if (
    /^0x/i.test(value) ||
    !/^@?[\p{L}\p{M}\p{N}_. -]{2,80}$/u.test(value) ||
    /^(?:www\.|https?\b)/i.test(value)
  )
    return
  return { term: value.replace(/^@/, "") }
}
export function useLookup([input, setInput]: import("./use-standing").Standing["search"]) {
  const [term, setTerm] = useState("")
  const [selected, select] = useState<{ name: string; address: string }>()
  const [invalid, setInvalid] = useState(false)
  const paging = usePage()
  const { cursor } = paging
  const results = useQuery({
    queryKey: ["profiles", term, cursor],
    enabled: !!term,
    queryFn: ({ signal }) => searchProfiles({ term, ...(cursor ? { cursor } : {}) }, signal),
    staleTime: 30000,
  })
  return {
    input,
    setInput: (text: string) => {
      if (possibleSecret(text)) {
        setInput("")
        setTerm("")
        select(undefined)
        paging.first()
        setInvalid(true)
        return
      }
      setInput(text)
      if (!text) {
        setTerm("")
        select(undefined)
        paging.first()
      }
      setInvalid(false)
    },
    results,
    term,
    paging,
    selected,
    select,
    invalid,
    submit() {
      const parsed = lookup(input)
      setInvalid(!parsed)
      if (!parsed) return
      paging.first()
      setTerm(parsed.term ?? "")
      if (parsed.term && term === parsed.term && !cursor) void results.refetch()
      select(parsed.address ? { address: parsed.address, name: parsed.address } : undefined)
    },
  }
}
const panelKey = (query: PanelQuery) => ["wallet-panel", query, options]
export function useRetainedHistory(address?: string) {
  const client = useQueryClient()
  const cache = client.getQueryCache()
  const state = useSyncExternalStore(
    (notify) =>
      cache.subscribe((event) => {
        if (event.query.queryKey[0] === "wallet-panel") notify()
      }),
    () =>
      address
        ? client.getQueryState<Awaited<ReturnType<typeof loadPanel>>>(
            panelKey({ address, family: "predictions", panel: "history" })
          )
        : undefined
  )
  return state?.status === "success" &&
    state.data &&
    !state.isInvalidated &&
    state.fetchStatus === "idle" &&
    state.data.address === address &&
    state.data.family === "predictions" &&
    state.data.panel === "history" &&
    !state.data.stale
    ? state.data
    : undefined
}
export function usePanel(address: string, family: Market, panel: Panel) {
  const paging = usePage()
  const { cursor } = paging
  const query = { address, family, panel, ...(cursor ? { cursor } : {}) }
  const result = useQuery({
    queryKey: panelKey(query),
    queryFn: ({ signal }) => loadPanel(query, signal),
    staleTime: 30000,
  })
  const data = result.data
  const times = data?.rows.map((r) => instant(r.at)) ?? []
  const observed = instant(data?.observed_at)
  const latest = times.reduce<bigint | undefined>(
    (max, t) =>
      t !== undefined && observed !== undefined && t <= observed && (max === undefined || t > max)
        ? t
        : max,
    undefined
  )
  return {
    paging,
    result,
    when: (index: number) => {
      const value = times[index]
      if (value === undefined || observed === undefined) return "Event time unavailable"
      if (value > observed) return "Future event time · age unknown"
      return (
        (latest === value ? "Latest dated on page · " : "") +
        String((observed - value) / 1000000000n) +
        " s before observation"
      )
    },
  }
}
