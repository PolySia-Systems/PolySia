import { useQuery } from "@tanstack/react-query"
import { useState } from "react"
import { useAction, useProtect, refused } from "@/platform/workspace/action"
import * as api from "../data/limits"

export const fields = ["concurrency", "budget"] as const
export const rules = api.constraints
type Key = (typeof fields)[number]
type Draft = {
  lifetime: string
  revision: number
  before: api.ReadCaps
  values: Record<Key, string>
}
type Review = Awaited<ReturnType<typeof api.change>>
export function useLimits(active: boolean) {
  const status = useQuery({
    enabled: active,
    queryKey: ["readLimits"],
    queryFn: ({ signal }) => api.inspect(signal),
    refetchInterval: 5000,
    retry: false,
    networkMode: "always",
  })
  const key = useQuery({
    queryKey: ["tabFingerprint"],
    queryFn: api.fingerprint,
    staleTime: Infinity,
  })
  const state = status.error ? undefined : status.data
  const [edit, set] = useState<Draft>()
  const [review, show] = useState<Review>()
  const [notice, say] = useState("")
  const [unknown, hold] = useState<Review>()
  useProtect(!!edit || !!unknown)
  const draft =
    edit ??
    (state && {
      lifetime: state.lifetime,
      revision: state.revision,
      before: state.requested,
      values: {
        concurrency: String(state.requested.concurrency ?? ""),
        budget: String(state.requested.budget ?? ""),
      },
    })
  const stale = !!edit && (edit.revision !== state?.revision || edit.lifetime !== state?.lifetime)
  const allowed = active && !!state?.permitted && !state.held && !stale && !!key.data
  if (review && !allowed) show(undefined)
  function update(k: Key, value: string) {
    if (!allowed || submit.isPending || unknown) return
    show(undefined)
    say("")
    if (draft) set({ ...draft, values: { ...draft.values, [k]: value } })
  }
  function invalid(k: Key) {
    const v = draft?.values[k]
    return !!v && (!/^[1-9][0-9]*$/.test(v) || Number(v) > (state?.maximum[k] ?? rules[k].maximum))
  }
  const check = useAction(async () => {
    if (!unknown) return
    const receipt = await api.change({
      body: unknown.request,
      before: unknown.before,
      commit: false,
      readBack: true,
    })
    if (receipt.committed) {
      hold(undefined)
      set(undefined)
      say(
        "Confirmed original change at revision " +
          receipt.resulting_revision +
          ". Compare the current limits below."
      )
      await status.refetch()
    } else say("No matching commit yet. A request may still be in flight. Do not repeat it.")
  })
  const submit = useAction(async (commit: boolean) => {
    if (!draft || !allowed || status.isFetching || fields.some(invalid) || unknown) return
    const body = review?.request ?? {
      lifetime: draft.lifetime,
      reference: crypto.randomUUID(),
      revision: draft.revision,
      change: {
        budget: Number(draft.values.budget) || null,
        concurrency: Number(draft.values.concurrency) || null,
      },
    }
    if (commit && !review) return
    try {
      const data = await api.change({ body, before: draft.before, commit })
      if (!commit) {
        show(data)
        return
      }
      say("Saved revision " + data.resulting_revision + ". Check adoption below.")
      show(undefined)
      set(undefined)
    } catch (e) {
      if (commit && !refused(e)) {
        hold(review)
        say("Outcome unknown. Check the original change before another edit.")
      } else say("Change unavailable. Check access, values and revision. Your edit is retained.")
      show(undefined)
    } finally {
      if (commit) await status.refetch()
    }
  })
  return {
    state,
    edit,
    draft,
    stale,
    review,
    update,
    invalid,
    submit,
    unknown,
    check,
    notice,
    allowed,
    fingerprint: key.data,
    status,
    discard: () => {
      set(undefined)
      show(undefined)
      say("")
    },
  }
}
