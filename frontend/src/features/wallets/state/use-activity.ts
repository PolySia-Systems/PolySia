import { exact } from "@/domain/strategy"
import { useList } from "@/platform/workspace/shared-directory"
import { useRef, useState } from "react"
import { useQuery } from "@tanstack/react-query"
import { workspaceQuery } from "@/platform/workspace/query"
import { refused, useAction } from "@/platform/workspace/action"
import * as api from "../data/activity"
export type { ComparisonCode } from "../data/activity"

export function useActivityRead(subject: api.Subject, enabled: boolean) {
  return useQuery({
    queryKey: ["account-section", subject, "execution"],
    queryFn: ({ signal }) => api.activity(subject, signal),
    enabled,
    gcTime: 0,
    retry: false,
    refetchInterval: 5000,
  })
}

export function useActivity(
  records: ReturnType<typeof useActivityRead>,
  proposalFailed: (error: unknown) => void
) {
  const workspace = useQuery(workspaceQuery)
  const shared = useList()
  const data = records.error ? undefined : records.data
  type Intervention = Extract<api.Command, { action: "pause" | "stop" }>
  type OrderCommand = Exclude<api.Command, Intervention>
  const [pending, setPending] = useState<OrderCommand>()
  const [intervention, setIntervention] = useState<Intervention>()
  const safety = useAction(api.command)
  const [quoted, setQuote] = useState<{ order: api.ProposedOrder; failure: number }>()
  const review = quoted?.order
  const [expired, setExpired] = useState(false)
  const [filter, choose] = useState<"all" | "live" | "shadow">("all")
  const context = useRef(0)
  const preview = useAction(async (request: api.Exercise) => {
    try {
      return await api.preview(request)
    } catch (error) {
      proposalFailed(error)
      throw error
    }
  })
  const effect = useAction(api.command)
  const [confirmed, setConfirmed] = useState<string>()
  const busy = effect.isPending || preview.isPending || safety.isPending
  const protectedReceipt =
    intervention &&
    data &&
    data.last_control === intervention.operation &&
    data.control === intervention.control + 1 &&
    data.paused &&
    data.stopped === (intervention.action === "stop")
  const drafts = workspace.error
    ? []
    : (workspace.data?.drafts.filter((d) => data?.strategies[d.id] === d.terms_id) ?? [])
  const subject = data && {
    lifetime: data.lifetime,
    revision: data.revision,
    session: data.session,
    wallet: data.wallet,
  }
  const blocker = !data
    ? "Check account evidence"
    : data.stopped
      ? "Exercise stopped"
      : data.paused
        ? "New entries paused"
        : !data.engine_loaded
          ? "Engine unavailable. New orders blocked"
          : !data.can_reconcile
            ? "Reconciliation unavailable. Contact the host operator"
            : !data.can_control
              ? "Intervention unavailable. Contact the host operator"
              : !data.can_increase
                ? "New entry permission required"
                : !data.writer
                  ? "Current writer unavailable"
                  : data.orders.some((o) => o.status === "disputed" || o.status === "uncertain")
                    ? "Reconcile the original order before another buy"
                    : undefined
  const reducible = (order: api.Activity["orders"][number]) =>
    data?.can_reduce &&
    data.writer &&
    data.engine_loaded &&
    !data.stopped &&
    order.side === "BUY" &&
    order.status === "closed" &&
    order.holding !== null &&
    exact(order.holding.remaining) > 0n
  const current =
    review &&
    quoted.failure === records.errorUpdatedAt &&
    data &&
    api.matchesQuote(review, data) &&
    filter !== "shadow" &&
    !safety.isPending &&
    (review.opening
      ? data.orders.some((o) => o.operation === review.opening && reducible(o))
      : !blocker &&
        drafts.some(
          (d) =>
            d.id === review.draft &&
            d.revision === review.revision &&
            d.terms_id === review.terms_id &&
            d.address === review.leader &&
            d.name === review.name
        ))
  if (review && !current) {
    setQuote(undefined)
    setExpired(true)
  }
  const outcome =
    pending && "review" in pending
      ? data?.orders.find(
          (o) =>
            o.operation === pending.operation &&
            o.draft === pending.draft &&
            o.revision === pending.revision &&
            o.subject.revision === pending.subject.revision &&
            o.opening === (pending.opening ?? null) &&
            o.terms_id === pending.terms_id &&
            o.review === pending.review
        )
      : undefined
  const receipt =
    pending &&
    data &&
    ("review" in pending
      ? !!outcome
      : pending.action === "cancel"
        ? data.orders.some(
            (o) => o.operation === pending.intent && o.cancelled_by === pending.operation
          )
        : data.orders.some(
            (o) =>
              o.operation === pending.intent &&
              (o.last_recheck === pending.operation || confirmed === pending.operation)
          ))
  if (pending?.action === "reconcile" && receipt && confirmed !== pending.operation)
    setConfirmed(pending.operation)
  const rejected = refused(effect.error)
  const unresolved = !!pending && !receipt && !rejected
  const canCheck = (intent: string) =>
    !unresolved || (pending.action === "reconcile" && pending.intent === intent)
  async function send(command: OrderCommand) {
    if (busy || (unresolved && (command.action !== "reconcile" || !canCheck(command.intent))))
      return
    effect.clear()
    setQuote(undefined)
    setPending(command)
    const reply = await effect.run(command)
    if (
      command.action === "reconcile" &&
      reply?.orders.some(
        (o) => o.operation === command.intent && o.last_recheck === command.operation
      )
    )
      setConfirmed(command.operation)
    await records.refetch()
  }
  return {
    data,
    blocker,
    reducible,
    filter,
    choose: (value: typeof filter) => {
      if (value !== filter) {
        context.current++
        choose(value)
      }
    },
    busy,
    review: current ? review : undefined,
    expired,
    intervention,
    protectedReceipt,
    protecting: safety.isPending,
    protectionRefused: refused(safety.error),
    receipt,
    outcome,
    rejected,
    unresolved,
    canCheck,
    pending,
    drafts,
    shared: shared.error ? undefined : shared.data,
    shadow: workspace.error ? undefined : workspace.data?.linked_runs,
    close: () => setQuote(undefined),
    refresh: () => records.refetch(),
    error: preview.error,
    prepare: async (
      draft: Pick<(typeof drafts)[number], "id" | "terms_id" | "revision">,
      opening?: string
    ) => {
      if (!subject || busy || unresolved) return
      setQuote(undefined)
      setExpired(false)
      preview.clear()
      const origin = context.current
      const quote = await preview.run({
        subject,
        draft: draft.id,
        ...(opening ? { opening } : {}),
        terms_id: draft.terms_id,
        revision: draft.revision,
        operation: crypto.randomUUID(),
      })
      if (quote && context.current === origin)
        setQuote({ order: quote, failure: records.errorUpdatedAt })
    },
    submit: () => {
      if (!current || !review || !subject || unresolved) return
      const { operation, draft, terms_id, revision } = review
      void send({
        subject,
        operation,
        draft,
        terms_id,
        revision,
        review: review.review,
        ...(review.opening
          ? { opening: review.opening, action: "reduce" as const }
          : { action: "dispatch" as const }),
      })
    },
    control: async (action: "pause" | "stop") => {
      if (!subject || !data || safety.isPending) return
      const request = { subject, operation: crypto.randomUUID(), control: data.control, action }
      setQuote(undefined)
      setIntervention(request)
      await safety.run(request)
      await records.refetch()
    },
    cancelEntry: (intent: string) => {
      if (subject && data && !busy)
        void send({
          subject,
          operation: crypto.randomUUID(),
          intent,
          control: data.control,
          action: "cancel",
        })
    },
    reconcile: (intent: string) => {
      if (subject)
        void send({ subject, intent, operation: crypto.randomUUID(), action: "reconcile" })
    },
  }
}
