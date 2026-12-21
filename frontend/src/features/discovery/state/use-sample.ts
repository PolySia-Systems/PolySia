import { useState } from "react"
import { useQuery } from "@tanstack/react-query"
import { useAction, useProtect, refused } from "@/platform/workspace/action"
import {
  savedSearch,
  reconcileSearches,
  findTraders,
  missingReceipt,
  browseBuyers,
  type BuyerOrder,
  type Command,
  type SearchState,
} from "../data/board"
import type { Board } from "../model/markets"

export function useSample(visible: boolean) {
  const [advanced, setAdvanced] = useState(false)
  const [first, setSample] = useState<Board>()
  const [visit, setVisit] = useState<{ cursor: string; prior: Board }>()
  const [anchors, setAnchors] = useState<Record<string, string | undefined>>({})
  const [uncertain, setUnresolved] = useState<Command>()
  const [retryable, setRetryable] = useState(false)
  const [historical, setHistorical] = useState(false)
  const [opened, setOpened] = useState<string>()
  const [status, setStatus] = useState<SearchState>()
  const window = useQuery({
    queryKey: ["discovery", "page", opened, visit?.cursor],
    queryFn: ({ signal }) => browseBuyers(opened!, first!, visit!.cursor, signal),
    enabled: !!(visible && advanced && visit && first && opened),
    retry: false,
    staleTime: Infinity,
    refetchOnWindowFocus: false,
    refetchOnReconnect: false,
  })
  const sample = visit ? (window.data ?? visit.prior) : first
  const view = sample?.discovery?.window
  const pageKey = view ? view.order + ":" + view.page : "seed:1"
  const subject = anchors[pageKey] ?? sample?.rows[0]?.address
  const setSubject = (address: string) => setAnchors((prev) => ({ ...prev, [pageKey]: address }))
  function browse(order: BuyerOrder, page: number) {
    if (!sample?.discovery || !first || !opened || uncertain || acquisition.isPending) return
    if (order === "seed" && page === 1) setVisit(undefined)
    else setVisit({ prior: sample, cursor: sample.discovery.revision + ":" + order + ":" + page })
  }
  const [limits, setLimits] = useState({ units: 6, cycles: 1 as 1 | 2, minutes: 5 })
  const directory = useQuery({
    enabled: visible && advanced,
    queryKey: ["discovery", "searches"],
    queryFn: ({ signal }) => savedSearch(undefined, signal),
    retry: false,
    refetchOnWindowFocus: false,
  })
  const [seen, setSeen] = useState<typeof directory.data>()
  const acquisition = useAction(async (input: Command | string) => {
    setRetryable(false)
    if (typeof input === "string") {
      try {
        const reply = await savedSearch(input, undefined, uncertain, status)
        return { ...reply, state: reconcileSearches(reply.data, status, uncertain) }
      } catch (error) {
        if (uncertain && missingReceipt(error)) setRetryable(true)
        throw error
      }
    }
    try {
      const reply = await findTraders(input, status)
      return { ...reply, state: reconcileSearches(reply.data, status, input) }
    } catch (error) {
      if (!refused(error) && status) setUnresolved(input)
      throw error
    }
  })
  // Freeze the command's original basis through readback. A directory that
  // overtakes the reply is reconciled only after the operation is resolved.
  if (!uncertain && !acquisition.isPending && directory.data && seen !== directory.data) {
    setSeen(directory.data)
    const next = directory.data.data
    if (!status || next.now_ms >= status.now_ms) setStatus(reconcileSearches(next, status))
  }
  useProtect(acquisition.isPending || !!uncertain)
  async function submit(input: Command | string) {
    if (
      acquisition.isPending ||
      (uncertain && input !== uncertain.reference && input !== uncertain)
    )
      return
    if (typeof input !== "string" && !uncertain) {
      if (directory.isError || directory.isFetching || input.lifetime !== status?.lifetime) return
      if (input.action !== "start") {
        const grant = status.history.find(
          (g) => g.search === input.search && g.generation === input.generation
        )
        if (
          !grant?.current ||
          grant.phase === "stopped" ||
          (input.action === "resume" && !grant.resumable)
        )
          return
      }
    }
    const reply = await acquisition.run(input)
    if (!reply) return
    setStatus(reply.state)
    setUnresolved(undefined)
    setHistorical(reply.historical)
    if (reply.historical && reply.data.selected === opened) {
      setVisit(undefined)
      setSample(undefined)
      setAnchors({})
      setOpened(undefined)
    }
    if (reply.board) {
      setVisit(undefined)
      setOpened(reply.data.selected!)
      // Retain the inspected identity, including an implicit first row. A
      // replacement sample cannot hand its actions to another participant.
      setAnchors({ "seed:1": subject ?? reply.board.rows[0]?.address })
      setSample(reply.board)
    }
  }
  return {
    subject,
    setSubject,
    advanced,
    setAdvanced,
    sample,
    browse,
    browsing: !!visit && window.isFetching,
    pageError: visit && window.error,
    status,
    confirmed: status?.recent ? status.verified.get(status.recent)?.receipt : undefined,
    directoryFailed: directory.isError,
    limits,
    setLimits,
    pending: acquisition.isPending || directory.isFetching || (!!visit && window.isFetching),
    error: acquisition.error ?? directory.error,
    uncertain,
    historical,
    retry: retryable && uncertain ? () => submit(uncertain) : undefined,
    check: (reference: string) => submit(reference),
    refresh: directory.refetch,
    scan: () =>
      status &&
      submit({
        lifetime: status.lifetime,
        reference: crypto.randomUUID(),
        action: "start",
        ...limits,
      }),
    limit: (search: string, generation: number, ceiling: number) =>
      status &&
      submit({
        lifetime: status.lifetime,
        reference: crypto.randomUUID(),
        action: "limit",
        search,
        generation,
        ceiling,
      }),
    change: (action: "stop" | "resume", search: string, generation: number) =>
      status &&
      submit({
        lifetime: status.lifetime,
        reference: crypto.randomUUID(),
        action,
        search,
        generation,
      }),
  }
}
