import { useQuery } from "@tanstack/react-query"
import { useState } from "react"
import {
  searchProfiles,
  loadPanel,
  loadRules,
  options,
  type PanelQuery,
  type Identity,
} from "../data/profile"
import { instant } from "@/domain/instant"
import type { Market } from "../model/markets"
export type Panel = PanelQuery["panel"]
export type Position = Identity

function lookup(input: string) {
  const text = input.trim()
  const url =
    /^https:\/\/(?:www\.)?polymarket\.com\/(?:profile\/(0x[a-f0-9]{40})|@([a-z0-9._-]{2,80}))\/?$/i.exec(
      text
    )
  const value = url?.[1] ?? url?.[2] ?? text
  if (/^0x[a-f0-9]{40}$/i.test(value)) return { address: value.toLowerCase() }
  if (
    /^0x/i.test(value) ||
    !/^@?[\p{L}\p{M}\p{N}_. -]{2,80}$/u.test(value) ||
    /^(?:www\.|https?\b)/i.test(value)
  )
    return
  return { term: value.replace(/^@/, "") }
}
function usePage() {
  const [trail, set] = useState<string[]>([])
  return {
    cursor: trail.at(-1),
    page: trail.length + 1,
    first: () => set([]),
    back: () => set(trail.slice(0, -1)),
    cycle: (next?: string | null) => !!next && trail.includes(next),
    more: (cursor: string) => {
      if (!trail.includes(cursor)) set([...trail, cursor])
    },
  }
}
export function useLookup() {
  const [input, setInput] = useState("")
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
    setInput,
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
export function usePanel(address: string, family: Market, panel: Panel) {
  const paging = usePage()
  const { cursor } = paging
  const query = { address, family, panel, ...(cursor ? { cursor } : {}) }
  const result = useQuery({
    queryKey: ["wallet-panel", query, options],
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
export function useRules(identity: Identity, outcome: string) {
  return useQuery({
    queryKey: ["rules", identity, outcome],
    queryFn: ({ signal }) => loadRules(identity, outcome, signal),
    staleTime: 30000,
  })
}
