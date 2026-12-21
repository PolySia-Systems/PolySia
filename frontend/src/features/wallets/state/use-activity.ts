import { exact } from "@/domain/strategy"
import { useList } from "@/platform/workspace/shared-directory"
import { createContext, useContext, useLayoutEffect, useRef, useState } from "react"
import { useQuery } from "@tanstack/react-query"
import { workspaceQuery } from "@/platform/workspace/query"
import { refused, useAction } from "@/platform/workspace/action"
import * as api from "../data/activity"
export type { ComparisonCode } from "../data/activity"

type Attempt = api.Reference & { phase: "sending" | "unconfirmed" | "verified" | "refused" }
const unresolved = (item: Attempt) => item.phase === "sending" || item.phase === "unconfirmed"
const protective = (item: Attempt) => item.action === "pause" || item.action === "stop"

// Wallets survives the return shield. The private observer and quote do not.
export function useActivityRequests() {
  return useState<Attempt[]>([])
}
export const ActivityRequests = createContext<ReturnType<typeof useActivityRequests> | null>(null)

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
  const [requests, update] = useContext(ActivityRequests)!
  const mounted = useRef(false)
  useLayoutEffect(() => {
    mounted.current = true
    return () => {
      mounted.current = false
    }
  }, [])
  const scoped = data ? requests.filter((item) => api.sameSubject(item, data)) : []
  const controls = scoped.filter(protective)
  const orders = scoped.filter((item) => !protective(item))
  const protecting = controls.some((item) => item.phase === "sending")
  const waiting = orders.filter(unresolved)
  const pending = orders.at(-1)
  const outcome = pending && data && api.receipt(pending, data)
  useLayoutEffect(() => {
    if (
      !data ||
      !requests.some(
        (item) =>
          item.phase === "unconfirmed" && api.sameSubject(item, data) && api.receipt(item, data)
      )
    )
      return
    update((list) =>
      list.map((item) =>
        item.phase === "unconfirmed" && api.sameSubject(item, data) && api.receipt(item, data)
          ? { ...item, phase: "verified" }
          : item
      )
    )
  }, [data, requests, update])

  async function execute(command: api.Command) {
    const ref = api.reference(command)
    const attempt: Attempt = { ...ref, phase: "sending" }
    update((list) => [
      ...list.filter(
        (item) =>
          !api.sameSubject(item, ref.subject) ||
          protective(item) !== protective(attempt) ||
          unresolved(item)
      ),
      attempt,
    ])
    let phase: Attempt["phase"] = "unconfirmed"
    try {
      const reply = await api.command(command)
      if (command.action === "reconcile" && api.receipt(ref, reply)) phase = "verified"
    } catch (error) {
      if (refused(error)) phase = "refused"
    } finally {
      update((list) =>
        list.map((item) =>
          item.operation === ref.operation && item.phase === "sending" ? { ...item, phase } : item
        )
      )
      if (mounted.current) void records.refetch()
    }
  }
  const safety = useAction(execute)
  const [quoted, setQuote] = useState<{ order: api.ProposedOrder; failure: number }>()
  const review = quoted?.order
  const [expired, setExpired] = useState(false)
  const [filter, choose] = useState<"all" | "live" | "shadow">("all")
  const context = useRef(0)
  const preview = useAction(async (request: api.Exercise) => {
    try {
      return await api.preview(request)
    } catch (error) {
      if (mounted.current) proposalFailed(error)
      throw error
    }
  })
  const effect = useAction(execute)
  const busy =
    effect.isPending ||
    preview.isPending ||
    protecting ||
    orders.some((item) => item.phase === "sending")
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
    !protecting &&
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
  const canCheck = (intent: string) =>
    waiting.every((item) => item.action === "reconcile" && item.match.intent === intent)
  async function send(command: api.Command) {
    if (busy || (waiting.length && (command.action !== "reconcile" || !canCheck(command.intent))))
      return
    setQuote(undefined)
    await effect.run(command)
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
    controls,
    protecting,
    earlier: waiting.filter((item) => item !== pending),
    receipt: pending?.phase === "verified",
    outcome: typeof outcome === "object" ? outcome : undefined,
    rejected: pending?.phase === "refused",
    unresolved: !!waiting.length,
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
      if (!subject || busy || waiting.length) return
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
      if (!current || !review || !subject || waiting.length) return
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
      if (!subject || !data || protecting) return
      const request = { subject, operation: crypto.randomUUID(), control: data.control, action }
      setQuote(undefined)
      await safety.run(request)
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
