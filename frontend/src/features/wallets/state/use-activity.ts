import { useList } from "@/platform/workspace/shared-directory"
import { useState } from "react"
import { useQuery } from "@tanstack/react-query"
import { workspaceQuery } from "@/platform/workspace/query"
import { refused, useAction } from "@/platform/workspace/action"
import * as api from "../data/activity"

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

export function useActivity(records: ReturnType<typeof useActivityRead>) {
  const workspace = useQuery(workspaceQuery)
  const shared = useList()
  const data = records.error ? undefined : records.data
  const [pending, setPending] = useState<api.Command>()
  const [review, setReview] = useState<api.ProposedOrder>()
  const [filter, choose] = useState<"all" | "live" | "shadow">("all")
  const preview = useAction(api.preview)
  const effect = useAction(api.command)
  const busy = effect.isPending || preview.isPending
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
        : !data.permitted
          ? "Separate test permission required"
          : !data.writer
            ? "Current writer unavailable"
            : data.orders.some((o) => o.status === "disputed" || o.status === "uncertain")
              ? "Reconcile the original order before another buy"
              : undefined
  const current =
    review &&
    data?.control === review.control &&
    !blocker &&
    drafts.some(
      (d) =>
        d.id === review.draft &&
        d.revision === review.revision &&
        d.terms_id === review.terms_id &&
        d.address === review.leader &&
        d.name === review.name
    )
  const receipt =
    pending &&
    data &&
    (pending.action === "dispatch"
      ? data.orders.some(
          (o) =>
            o.operation === pending.operation &&
            o.draft === pending.draft &&
            o.review === pending.review
        )
      : pending.action === "reconcile"
        ? data.orders.some(
            (o) => o.operation === pending.intent && o.last_recheck === pending.operation
          )
        : data.last_control === pending.operation && data.control === pending.control + 1)
  async function send(command: api.Command) {
    if (busy) return
    setReview(undefined)
    setPending(command)
    await effect.run(command)
    await records.refetch()
  }
  return {
    data,
    blocker,
    filter,
    choose,
    busy,
    review: current ? review : undefined,
    expired: !!review && !current,
    receipt,
    rejected: refused(effect.error),
    pending,
    drafts,
    shared: shared.error ? undefined : shared.data,
    shadow: workspace.error ? undefined : workspace.data?.linked_runs,
    close: () => setReview(undefined),
    refresh: () => records.refetch(),
    error: preview.error,
    prepare: async (draft: (typeof drafts)[number]) => {
      if (!subject || busy) return
      setReview(undefined)
      preview.clear()
      const quote = await preview.run({
        subject,
        draft: draft.id,
        terms_id: draft.terms_id,
        revision: draft.revision,
        operation: crypto.randomUUID(),
      })
      if (quote) setReview(quote)
    },
    submit: () => {
      if (!current || !review || !subject || (pending && !receipt)) return
      const { operation, draft, terms_id, revision } = review
      void send({
        subject,
        operation,
        draft,
        terms_id,
        revision,
        review: review.review,
        action: "dispatch",
      })
    },
    control: (action: "pause" | "stop") => {
      if (subject && data)
        void send({ subject, operation: crypto.randomUUID(), control: data.control, action })
    },
    reconcile: (intent: string) => {
      if (subject)
        void send({ subject, intent, operation: crypto.randomUUID(), action: "reconcile" })
    },
  }
}
