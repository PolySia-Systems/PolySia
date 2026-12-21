import { useState } from "react"
import { useQuery } from "@tanstack/react-query"
import { useAction, useProtect, refused } from "@/platform/workspace/action"
import {
  savedSearch,
  sameGrant,
  findTraders,
  missingReceipt,
  browseBuyers,
  type BuyerOrder,
  type Command,
  type Ledger,
} from "../data/board"
import type { Board } from "../model/markets"

export function useSample(visible: boolean) {
  const [advanced, setAdvanced] = useState(false)
  const [first, setSample] = useState<Board>()
  const [visit, setVisit] = useState<{ cursor: string; prior: Board }>()
  const [anchors, setAnchors] = useState<Record<string, string | undefined>>({})
  const [unresolved, setUnresolved] = useState<{ command: Command; before: Ledger }>()
  const uncertain = unresolved?.command
  const [retryable, setRetryable] = useState(false)
  const [historical, setHistorical] = useState(false)
  const [opened, setOpened] = useState<string>()
  const [last, setLast] = useState<Ledger>()
  // A directory refresh carries current eligibility, never the acknowledgement
  // of a particular tab's command. Keep only the verified operation itself.
  const [confirmed, setConfirmed] = useState<{
    effect: NonNullable<Ledger["applied"]>
    action: Command["action"]
  }>()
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
  const status =
    unresolved?.before ??
    (directory.data && (!last || directory.data.data.now_ms > last.now_ms)
      ? directory.data.data
      : last)
  const matched =
    confirmed &&
    status?.history.find(
      (g) =>
        g.current &&
        status.lifetime === confirmed.effect.lifetime &&
        sameGrant(g, confirmed.effect) &&
        g.last_change.generation >= confirmed.effect.generation &&
        g.used >= confirmed.effect.used &&
        g.completed >= confirmed.effect.completed &&
        (g.last_change.generation !== confirmed.effect.generation ||
          g.last_change.reference === confirmed.effect.reference)
    )
  if (confirmed && status && !matched) setConfirmed(undefined)
  const acquisition = useAction(async (input: Command | string) => {
    setRetryable(false)
    if (typeof input === "string") {
      try {
        return await savedSearch(input, undefined, uncertain, status)
      } catch (error) {
        if (uncertain && missingReceipt(error)) setRetryable(true)
        throw error
      }
    }
    try {
      return await findTraders(input, status)
    } catch (error) {
      if (!refused(error) && status) setUnresolved({ command: input, before: status })
      throw error
    }
  })
  useProtect(acquisition.isPending || !!uncertain)
  async function submit(input: Command | string) {
    if (
      acquisition.isPending ||
      (uncertain && input !== uncertain.reference && input !== uncertain)
    )
      return
    const reply = await acquisition.run(input)
    if (!reply) return
    setLast(reply.data)
    const { request, applied } = reply.data
    if (
      request &&
      applied &&
      (request.action !== "start" || uncertain || typeof input !== "string")
    )
      setConfirmed({ effect: applied, action: request.action })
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
    confirmed: matched ? confirmed : undefined,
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
