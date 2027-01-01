import { useRef, useState } from "react"
import { useQuery } from "@tanstack/react-query"
import { assessAmounts } from "@/domain/strategy"
import { useAction, useProtect, refused } from "@/platform/workspace/action"
import {
  savedSearch,
  searchView,
  trackCommand,
  findTraders,
  missingReceipt,
  browseBuyers,
  type BuyerOrder,
  type Command,
  type SearchState,
} from "../data/board"
import { grantIssue, isScheduled } from "../model/scope"
import type { Board, ResearchTrial } from "../model/markets"

export function useSample(visible: boolean) {
  const [first, setSample] = useState<Board>()
  const [visit, setVisit] = useState<{ cursor: string; prior: Board }>()
  const [anchors, setAnchors] = useState<Record<string, string | undefined>>({})
  const [uncertain, setUnresolved] = useState<Command>()
  const [retryable, setRetryable] = useState(false)
  const [historical, setHistorical] = useState(false)
  const [record, setRecord] = useState<SearchState["record"]>()
  const [opened, setOpened] = useState<string>()
  const [status, setStatus] = useState<SearchState>()
  const [draft, setDraft] = useState<{ lifetime: string; trial: ResearchTrial }>()
  // Only the unsent draft is withdrawn. Recovery displays the original command itself.
  if (!visible && draft) setDraft(undefined)
  const trial = draft && draft.lifetime === status?.lifetime ? draft.trial : undefined
  const assessment = trial && assessAmounts(trial)
  function setTrial(value?: ResearchTrial) {
    setDraft(value && status ? { lifetime: status.lifetime, trial: value } : undefined)
  }
  const window = useQuery({
    queryKey: ["discovery", "page", opened, record?.cycle, visit?.cursor],
    queryFn: ({ signal }) => browseBuyers(opened!, first!, visit!.cursor, signal, record?.cycle),
    enabled: !!(visible && visit && first && opened),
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
    else {
      const cursor = sample.discovery.revision + ":" + order + ":" + page
      if (visit?.cursor === cursor && window.isError) void window.refetch()
      else setVisit({ prior: sample, cursor })
    }
  }
  const [limits, setLimits] = useState({
    units: 6,
    cycles: 1,
    minutes: 5,
    enrich: false,
    settlements: false,
  })
  const limitIssue = grantIssue({ ...limits, trial })
  const operation = useRef<ReturnType<typeof trackCommand> | undefined>(undefined)
  const directory = useQuery({
    enabled: visible,
    queryKey: ["discovery", "searches"],
    queryFn: async ({ signal }) => {
      const read = savedSearch(undefined, signal)
      operation.current?.observe(read, signal)
      const listing = await read
      // Only the first directory read can open a retained result. A refresh
      // cannot replace a chosen check or acknowledge an unresolved command.
      if (first || status || uncertain || operation.current) return listing
      const saved = listing.data.history.find(
        (g) => g.available && (!g.closed || isScheduled(g.cycles))
      )
      if (!saved) return listing
      try {
        const latest = await savedSearch(saved.search, signal)
        if (
          latest.data.lifetime === listing.data.lifetime &&
          latest.data.now_ms >= listing.data.now_ms
        )
          return latest
      } catch (error) {
        if (signal.aborted) throw error
      }
      // A broken retained result must not prevent opening a different one.
      return listing
    },
    retry: false,
    refetchOnWindowFocus: false,
  })
  const [seen, setSeen] = useState<typeof directory.data>()
  const acquisition = useAction(
    async ({ input, cycle }: { input: Command | string; cycle?: number }) => {
      setRetryable(false)
      if (typeof input !== "string" && status) operation.current ??= trackCommand(input, status)
      const active = operation.current
      try {
        const reply =
          typeof input === "string"
            ? await savedSearch(input, undefined, active?.command, cycle)
            : await findTraders(input)
        const state = active ? await active.confirm(reply.data) : searchView(reply.data, status)
        operation.current = undefined
        return { ...reply, state }
      } catch (error) {
        if (active) {
          if (typeof input === "string") setRetryable(missingReceipt(error))
          else if (!uncertain && refused(error)) operation.current = undefined
          else setUnresolved(active.command)
        }
        throw error
      }
    }
  )
  // Freshness chooses current controls only. It never selects command evidence.
  if (
    !uncertain &&
    !acquisition.isPending &&
    !directory.isFetching &&
    !directory.isError &&
    directory.data &&
    seen !== directory.data
  ) {
    setSeen(directory.data)
    const next = directory.data.data
    if (draft && draft.lifetime !== next.lifetime) setTrial()
    if (!status && !first && directory.data.board) {
      setSample(directory.data.board)
      setOpened(next.selected!)
      setRecord(next.record)
    }
    if (!status || next.now_ms >= status.now_ms) setStatus(searchView(next, status))
  }
  useProtect(acquisition.isPending || !!uncertain)
  async function submit(input: Command | string, cycle?: number) {
    if (
      acquisition.isPending ||
      (uncertain && input !== uncertain.reference && input !== uncertain)
    )
      return
    if (typeof input !== "string" && !uncertain) {
      if (directory.isError || directory.isFetching || input.lifetime !== status?.lifetime) return
      if (input.action === "start") {
        if (!status.can_start) return
      } else {
        const grant = status.history.find(
          (g) => g.search === input.search && g.generation === input.generation
        )
        if (!grant?.actions?.includes(input.action)) return
      }
    }
    const reply = await acquisition.run({ input, cycle })
    if (!reply) return
    setStatus(reply.state)
    if (reply.data.request?.action === "start") setTrial()
    setUnresolved(undefined)
    setHistorical(reply.historical)
    if (reply.historical && reply.data.selected === opened) {
      setVisit(undefined)
      setSample(undefined)
      setAnchors({})
      setOpened(undefined)
      setRecord(undefined)
    }
    if (reply.board) {
      setVisit(undefined)
      setOpened(reply.data.selected!)
      setRecord(reply.data.record)
      // Retain the inspected identity, including an implicit first row. A
      // replacement sample cannot hand its actions to another participant.
      setAnchors({ "seed:1": subject ?? reply.board.rows[0]?.address })
      setSample(reply.board)
      return true
    }
  }
  return {
    subject,
    setSubject,
    trial,
    setTrial,
    assessment,
    sample,
    opened,
    record,
    browse,
    browsing: !!visit && window.isFetching,
    pageError: visit && window.error,
    retryPage: () => void window.refetch(),
    status,
    confirmed: status?.recent ? status.verified.get(status.recent)?.receipt : undefined,
    directoryFailed: directory.isError,
    unopened:
      !first &&
      !acquisition.isPending &&
      !directory.isFetching &&
      !uncertain &&
      status?.history.some((g) => g.available && (!g.closed || isScheduled(g.cycles))),
    limits,
    limitIssue,
    setLimits,
    pending: acquisition.isPending || directory.isFetching || (!!visit && window.isFetching),
    error: acquisition.error ?? directory.error,
    uncertain,
    historical,
    retry: retryable && uncertain ? () => submit(uncertain) : undefined,
    check: (reference: string, cycle?: number) => submit(reference, cycle),
    refresh: directory.refetch,
    scan: () =>
      status &&
      !limitIssue &&
      (!trial || assessment?.plan) &&
      submit({
        lifetime: status.lifetime,
        reference: crypto.randomUUID(),
        action: "start",
        units: limits.units,
        cycles: limits.cycles,
        minutes: limits.minutes,
        ...(limits.enrich ? { enrich: true } : {}),
        ...(limits.settlements ? { settlements: true } : {}),
        ...(trial && assessment?.plan
          ? {
              trial: {
                ...trial,
                budget_usd: assessment.plan.budget_usd,
                entry_usd: assessment.plan.entry_usd,
              },
            }
          : {}),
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
