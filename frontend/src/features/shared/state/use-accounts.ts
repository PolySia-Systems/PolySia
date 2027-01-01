import { decisionLabel, memberLabel } from "../model/decision"
export { usePage, type Browse } from "@/platform/workspace/paging"
export { useReportOffline } from "@/platform/workspace/reports"
import { useVerifiedReport } from "@/platform/workspace/reports"
import { useControlActivity, useControlResult } from "@/platform/workspace/control-activity"
import { useQuery, useQueryClient } from "@tanstack/react-query"
import { observationLinks } from "../data/evidence"
import { useState, useMemo } from "react"
import { workspaceQuery } from "@/platform/workspace/query"
import { readers } from "@/platform/workspace/readers"
import { useAction, refused, useProtect } from "@/platform/workspace/action"
import * as api from "../data/accounts"

export type { Input, Account, Control, Pair, Start } from "../data/accounts"
type Action = { action: api.Control; member?: string; version: string }
export { useList } from "@/platform/workspace/shared-directory"
export function useStart(active: boolean) {
  const client = useQueryClient()
  const drafts = useQuery({ ...workspaceQuery, select: (w) => w.drafts })
  const [proposal, set] = useState<api.Start>()
  const [pending, retain] = useState<api.Start>()
  const [retryable, allowRetry] = useState(false)
  const [status, show] = useState("")
  const [found, remember] = useState<string>()
  useProtect(!!pending)
  const check = useAction(api.source)
  const review = useAction(async (input: Parameters<typeof api.preview>[0]) => {
    set(undefined)
    const result = await api.preview(input)
    set(result)
  })
  const slots = useQuery({
    ...readers,
    enabled: active && !!proposal && proposal.review.mode === "joint_shadow_forward",
  })
  const commit = useAction(
    async ({ intent, dispatch }: { intent: api.Start; dispatch: boolean }) => {
      if (!pending && dispatch) {
        const pair = intent.request.drafts
        if (
          !active ||
          intent !== proposal ||
          drafts.isError ||
          drafts.isFetching ||
          !drafts.data ||
          pair.some(
            ([id, revision]) => !drafts.data?.some((d) => d.id === id && d.revision === revision)
          )
        )
          throw new Error("Review the current drafts before starting.")
      }
      const id = intent.request.shared_account_id
      if (pending && (intent !== pending || (dispatch && !retryable))) return
      allowRetry(false)
      show(dispatch ? "Creating this simulation…" : "Checking this account…")
      retain(intent)
      let outcome: "committed" | "existing" | undefined
      let current
      if (dispatch) {
        try {
          const receipt = await api.start(intent)
          current = receipt.current
          outcome = receipt.outcome === "committed" ? "committed" : "existing"
        } catch (e) {
          if (!pending && refused(e)) {
            retain(undefined)
            set(undefined)
            show(e instanceof Error ? e.message : "Request refused.")
            return
          }
        }
      }
      try {
        const data = current ?? (await api.account(id, undefined, intent))
        client.setQueryData(api.jointReportKey(id), data)
        void client.invalidateQueries({ queryKey: ["jointList"] })
        remember(id)
        retain(undefined)
        const off =
          "supervised" in data.state &&
          !data.state.supervised &&
          !data.state.restore_hold &&
          Object.values(data.state.members).every((member) => member.paused)
        const result =
          outcome === "committed"
            ? "Created"
            : outcome === "existing"
              ? "Existing simulation returned"
              : "Simulation found"
        show(
          result +
            (off
              ? " · Monitoring off · Both entries paused. Open the account to start monitoring."
              : ". Verified the frozen account. Current controls are separate.") +
            (!outcome ? " The creating request is unknown." : "")
        )
      } catch (error) {
        allowRetry(api.absent(error))
        show(
          api.absent(error)
            ? "No account found yet. The original request could still arrive. Check again or resend only these terms."
            : "Current account unverified. Keep this ID and check again before another start."
        )
      }
    }
  )
  return {
    drafts,
    proposal,
    tapeError: api.invalidTape(review.error),
    pending,
    retryable,
    status,
    found,
    review,
    commit,
    slots,
    check,
    clear: () => {
      set(undefined)
      show("")
      remember(undefined)
      review.clear()
      commit.clear()
    },
  }
}
export type StartState = ReturnType<typeof useStart>
export function useAccount(id: string, verifiedStart: boolean) {
  return useQuery<api.Account>({
    queryKey: api.jointReportKey(id),
    // Only the just-verified start supplies the first read. Reopening other accounts revalidates controls.
    staleTime: verifiedStart ? 3000 : 0,
    queryFn: ({ signal, client, queryKey }) =>
      api.account(id, signal, undefined, client.getQueryData<api.Account>(queryKey)),
    retry: false,
    refetchOnWindowFocus: "always",
    refetchOnReconnect: "always",
    refetchInterval: (q) =>
      q.state.data && "supervised" in q.state.data.state && q.state.data.state.supervised
        ? 30000
        : false,
  })
}
export function usePeriod(run: api.Account, dates?: { from: string; through: string }) {
  const id = run.shared_account_id
  const query = useQuery({
    queryKey: ["jointPeriod", id, dates],
    enabled: !!dates,
    queryFn: ({ signal }) => api.period(run, dates!, signal),
    retry: false,
  })
  return { query, data: useVerifiedReport(id, query.data) }
}
export function useStepHistory() {
  type Pending = api.Step & { snapshot: string; retryable: boolean; supersededAt?: string }
  const [unconfirmed, set] = useState<Record<string, Pending>>({})
  useProtect(Object.keys(unconfirmed).length > 0)
  return {
    activity: useControlActivity(),
    unconfirmed,
    retain: (step: api.Step, snapshot: string, retryable = false, supersededAt?: string) =>
      set((old) => ({
        ...old,
        [step.shared_account_id]: { ...step, snapshot, retryable, supersededAt },
      })),
    settle: (step: api.Step) =>
      set((old) => {
        if (old[step.shared_account_id]?.step_id !== step.step_id) return old
        const next = { ...old }
        delete next[step.shared_account_id]
        return next
      }),
  }
}
export type Steps = ReturnType<typeof useStepHistory>

export function useCommands(run: api.Account, steps: Steps, blocked: boolean) {
  const client = useQueryClient()
  const id = run.shared_account_id
  const [review, set] = useState<Action>()
  const [message, show] = useState("")
  const pending = steps.unconfirmed[id]
  const current = useControlResult(steps.activity, id, blocked)
  const slots = useQuery({ ...readers, enabled: review?.action === "supervise" })
  async function inspect(snapshot?: api.Account | null) {
    const queryKey = api.jointReportKey(id)
    await client.cancelQueries({ queryKey })
    const data =
      snapshot && client.getQueryData(queryKey) === run
        ? snapshot
        : await api.account(id, undefined, undefined, client.getQueryData<api.Account>(queryKey))
    client.setQueryData(queryKey, data)
    return data
  }
  const commit = useAction(async (input: Action) => {
    if (
      blocked ||
      run.version !== input.version ||
      (input.action === "resume" && run.resume_blocker)
    )
      return
    set(undefined)
    show("")
    const finish = steps.activity.begin(
      id,
      [input.action, input.member && memberLabel(input.member, run.config.members), input.member]
        .filter(Boolean)
        .join(" · ")
    )
    let status = ""
    let receipt
    try {
      receipt = await api.control(run, input.action, input.member)
      status = receipt.outcome === "committed" ? "Change committed." : "No change needed."
    } catch (e) {
      status =
        refused(e) && e instanceof Error
          ? e.message
          : "Outcome unknown. This request is not attributed."
    }
    void client.invalidateQueries({ queryKey: readers.queryKey })
    try {
      const data = await inspect(receipt?.current)
      if (receipt) {
        try {
          if (data !== receipt.current) api.checkResult(receipt, data, run)
        } catch {
          finish("Outcome unknown. The reported effect conflicts with this account.")
          return
        }
      }
      finish(
        status +
          (receipt && receipt.version !== data.version
            ? " The current account has changed since this result."
            : " Current account checked.")
      )
    } catch {
      finish(status + " Readback failed. Verify the current account before continuing.")
      void client.invalidateQueries({ queryKey: api.jointReportKey(id) })
    }
  })
  const step = useAction(async (mode: "check" | "retry" | undefined) => {
    if (
      (mode && !pending) ||
      (!mode && pending) ||
      (mode === "retry" && (!pending.retryable || pending.version !== run.version || blocked))
    )
      return
    const command: api.Step = pending
      ? { shared_account_id: id, version: pending.version, step_id: pending.step_id }
      : {
          shared_account_id: id,
          version: run.version,
          step_id: crypto.randomUUID(),
        }
    const snapshot = pending?.snapshot ?? run.config.snapshot_sha256
    steps.retain(command, snapshot)
    show(mode === "check" ? "Checking journal…" : "Waiting for one decision…")
    let receipt
    if (mode !== "check") {
      try {
        receipt = await api.step(command)
      } catch (e) {
        if (!pending && refused(e)) {
          steps.settle(command)
          show(e instanceof Error ? e.message : "Step refused.")
          void client.invalidateQueries({ queryKey: api.jointReportKey(id) })
          return
        }
      }
    }
    try {
      const data = await inspect()
      if (!("schedule" in data.config) || data.config.snapshot_sha256 !== snapshot)
        return show("The frozen Replay changed. Check the original account and step.")
      const rows = data.state.journal.filter((r) => "step_id" in r && r.step_id === command.step_id)
      if (
        rows.length === 1 &&
        "expected_version" in rows[0] &&
        rows[0].expected_version === command.version &&
        (!receipt || receipt.decision === rows[0].kind)
      ) {
        steps.settle(command)
        show("Step " + command.step_id + " verified · " + decisionLabel(rows[0]))
        return
      }
      if (!rows.length && receipt?.outcome === "unchanged" && data.finished) {
        steps.settle(command)
        show("Replay finished. No additional decision.")
        return
      }
      if (!receipt && !rows.length && data.version !== command.version) {
        // Replay checks the prior step ID and version under lock before posting.
        steps.retain(command, snapshot, false, data.version)
        show("")
        return
      }
      if (!receipt && !rows.length && !data.finished) {
        steps.retain(command, snapshot, true)
        show(
          "Step not found yet. The original request could still arrive. Check again or resend this step."
        )
        return
      }
    } catch {
      /* Only a verified step can advance the interaction. */
    }
    show("Outcome unknown. Check the same step in the journal. No further step has been sent.")
  })
  return {
    lookup: useMemo(() => observationLinks(run), [run]),
    review,
    slots,
    commit,
    step,
    message,
    current,
    pending,
    acknowledge:
      pending?.supersededAt === run.version && pending.snapshot === run.config.snapshot_sha256
        ? () => {
            steps.settle(pending)
            show("Step " + pending.step_id + " remains unattributed. No new step was sent.")
          }
        : undefined,
    busy: (!!current && !current.result) || commit.isPending || step.isPending,
    open: (action: api.Control, member?: string) => set({ action, member, version: run.version }),
    close: () => set(undefined),
  }
}
