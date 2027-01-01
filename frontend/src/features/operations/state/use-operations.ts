import { useCurrent, refreshAttention } from "@/platform/workspace/use-directory"
import { useLimits } from "./use-limits"
import { useEffect, useRef, useState } from "react"
import { useQuery, useQueryClient } from "@tanstack/react-query"
import { useAction, refused } from "@/platform/workspace/action"
import { nextAction, scanSeconds } from "@/domain/signals"
import { readers } from "@/platform/workspace/readers"
import { useAlertHistory } from "@/platform/workspace/use-alert-history"
import { readiness } from "@/platform/workspace/readiness"
import { readControl } from "@/platform/workspace/connections"
import {
  changeControl,
  discover,
  hostDetails,
  type SendCommand,
  release,
  request,
  locationCheck,
  diagnostic,
} from "../data/status"
import { transfer } from "../data/transfer"

type Restriction = SendCommand["state"]
function lifting(from: Restriction, to: Restriction) {
  return from === "halted" || to === "open"
}

export function useOperations(active: boolean, reduced: boolean, installed: boolean) {
  const interval = reduced ? 60000 : 30000
  const limits = useLimits(active)
  const [tick, update] = useState(() => performance.now())
  useEffect(() => {
    if (!active) return
    const timer = setInterval(() => update(performance.now()), 1000)
    return () => clearInterval(timer)
  }, [active])
  const refresh = useRef(false)
  const shared = {
    enabled: active,
    retry: false,
    refetchOnWindowFocus: "always" as const,
    refetchOnReconnect: "always" as const,
    networkMode: "always" as const,
  }
  const health = useQuery({
    ...shared,
    queryKey: ["health"],
    queryFn: ({ signal }) => readiness(signal),
    refetchInterval: interval,
  })
  const control = useQuery({
    ...shared,
    enabled: active && installed,
    queryKey: ["send-control"],
    queryFn: ({ signal }) => readControl(signal),
    refetchInterval: interval,
  })
  const current = useCurrent(control.data?.validUntil)
  const client = useQueryClient()
  useEffect(() => {
    if (!active) void client.resetQueries({ queryKey: ["host-details"], exact: true })
  }, [active, client])
  const host = useHostObservation()
  const { status: history, history: recentHistory } = useAlertHistory(false)
  const [attempted, setAttempted] = useState<SendCommand & { lostReply?: string }>()
  const notice = useQuery({
    ...shared,
    queryKey: ["releaseStatus"],
    queryFn: ({ signal }) => release(signal),
    refetchInterval: interval,
  })
  const slots = useQuery({ ...readers, enabled: active, refetchInterval: interval })
  const geo = useQuery({
    ...shared,
    queryKey: ["restriction"],
    queryFn: ({ signal }) => {
      const manual = refresh.current
      refresh.current = false
      return locationCheck(signal, manual)
    },
    refetchInterval: 60000,
  })
  const workspace = health.data?.environment
  const revision = health.data?.release.source_revision
  const [identity, bind] = useState<{ workspace: string; revision: string }>()
  if (workspace && revision && !identity) bind({ workspace, revision })
  const moved = !!identity && (workspace !== identity.workspace || revision !== identity.revision)
  const ready = !!identity && !moved && !health.error && health.data?.ready
  async function sameInstallation() {
    const updated = await health.refetch({ cancelRefetch: false })
    return (
      !updated.error &&
      updated.data?.ready &&
      !!identity &&
      updated.data.environment === identity.workspace &&
      updated.data.release.source_revision === identity.revision
    )
  }
  const currentControl = current && !control.error && !control.isPaused ? control.data : undefined
  function canChange(from: Restriction, to: Restriction, reviewed: number) {
    return (
      active &&
      installed &&
      from !== to &&
      currentControl?.revision === reviewed &&
      currentControl.state === from &&
      (!lifting(from, to) ||
        (!!ready && !health.isFetching && !health.isPaused && !control.isFetching))
    )
  }
  const protect = useAction(async ({ from, ...change }: SendCommand & { from: Restriction }) => {
    setAttempted(undefined)
    if (
      !canChange(from, change.state, change.revision) ||
      !currentControl ||
      currentControl.validUntil <= performance.now()
    )
      throw new Error("Check current restrictions before making a change.")
    // A prior halt makes even a partial release a fresh financial decision.
    // The server still performs its own revision, outstanding-order and authority checks.
    if (lifting(from, change.state)) {
      const [verified, latest] = await Promise.all([
        sameInstallation(),
        control.refetch({ cancelRefetch: false }),
      ])
      // Either read may finish first. A later refresh can revoke the earlier
      // result before the other read returns, even on the same installation.
      const status = client.getQueryState<Awaited<ReturnType<typeof readiness>>>(["health"])
      const restriction = client.getQueryState(["send-control"])
      if (
        !verified ||
        !identity ||
        status?.status !== "success" ||
        status.fetchStatus !== "idle" ||
        status.isInvalidated ||
        !status.data?.ready ||
        status.data.environment !== identity.workspace ||
        status.data.release.source_revision !== identity.revision
      )
        throw new Error("Verify the current installation before resuming orders.")
      if (
        restriction?.status !== "success" ||
        restriction.fetchStatus !== "idle" ||
        restriction.isInvalidated ||
        restriction.data !== latest.data ||
        latest.error ||
        latest.isPaused ||
        !latest.data ||
        latest.data.state !== from ||
        latest.data.revision !== change.revision ||
        latest.data.validUntil <= performance.now()
      )
        throw new Error(
          "Send restrictions changed or could not be verified. Review again. Nothing sent."
        )
    }
    setAttempted(change)
    try {
      await changeControl(change)
    } catch (error) {
      if (refused(error)) {
        setAttempted(undefined)
        throw error
      }
      // A transport failure can follow a commit. Keep the command for
      // automatic and manual readback without issuing another write.
      setAttempted({
        ...change,
        lostReply: error instanceof Error ? error.message : "The reply could not be verified.",
      })
    } finally {
      await Promise.all([control.refetch(), refreshAttention(client)])
    }
  })
  const age = geo.data ? Math.max(0, geo.data.age + tick - geo.data.started) : Infinity
  const fresh =
    !!geo.data &&
    !geo.data.stale &&
    !geo.isFetching &&
    !geo.error &&
    !moved &&
    workspace === geo.data.workspace &&
    age < geo.data.valid_seconds * 1000
  const [result, setResult] = useState("")
  const [attempt, identify] = useState<string>()
  const [discovery, explain] = useState("")
  const checkStable = useAction(async () => {
    if (!(await sameInstallation())) {
      explain("Installation unverified. No check requested.")
      return
    }
    try {
      const result = await discover()
      explain(
        result === "recent"
          ? "Checked within the last minute."
          : "Check requested. The host limits retries after a failure. Check the timestamp before deciding."
      )
    } catch {
      explain("Check unconfirmed. Verify private access and the stable channel.")
    } finally {
      await notice.refetch()
    }
  })
  const submit = useAction(async (offer: Parameters<typeof request>[0]) => {
    identify(offer.id)
    setResult("Checking the reviewed installation…")
    if (!(await sameInstallation())) {
      setResult("Installation unverified. No request sent.")
      return
    }
    try {
      const data = await request(offer)
      setResult(
        "Host acknowledged " +
          data.target +
          " · " +
          data.phase +
          ". Check the running revision separately."
      )
    } catch (error) {
      setResult(
        refused(error)
          ? "Request refused. Check the current offer."
          : "Outcome unknown. Inspect the host phase before trying again."
      )
    } finally {
      await notice.refetch()
    }
  })
  const cancel = useRef<AbortController | null>(null)
  const [copy, setCopy] = useState<
    Awaited<ReturnType<typeof transfer>> & { workspace: string; revision: string }
  >()
  const [message, setMessage] = useState("")
  useEffect(() => () => cancel.current?.abort(), [])
  // Private recovery bytes exist only for this verified Command Center visit.
  if (copy && (!active || !ready || copy.workspace !== workspace || copy.revision !== revision))
    setCopy(undefined)
  useEffect(() => {
    if (!ready || !active) cancel.current?.abort()
  }, [active, ready])
  const archive = useAction(async () => {
    const controller = new AbortController()
    cancel.current = controller
    setCopy(undefined)
    setMessage("")
    try {
      if (!identity || !(await sameInstallation())) throw Error()
      controller.signal.throwIfAborted()
      const value = await transfer(controller.signal)
      if (!(await sameInstallation())) throw Error()
      controller.signal.throwIfAborted()
      setCopy({ ...value, ...identity })
    } catch {
      setMessage(
        controller.signal.aborted
          ? "Transfer cancelled. No download offered."
          : "Transfer could not be verified. No download offered. Check the operator backup path."
      )
    } finally {
      cancel.current = null
    }
  })
  const server = health.data
  const scoped = !moved && !health.error && !!workspace
  const holderList =
    scoped && !slots.error && slots.data?.workspace === workspace ? slots.data : undefined
  // Include delivery latency. A stalled refresh cannot keep a previous poll current.
  const readerAge = holderList && Math.max(0, tick - holderList.requested)
  const unconfirmed = holderList?.holders.filter(
    (holder) =>
      holder.last_poll_ms === null ||
      holderList.observed_ms - holder.last_poll_ms + (readerAge ?? 0) >= 3 * scanSeconds * 1000
  )
  const degraded = scoped && server?.diagnostic.telemetry === "degraded"
  const evidence = [health, notice, slots, geo].map((query, i) => {
    const candidate =
      diagnostic(query.error) ?? (!i && !query.error ? server?.diagnostic : undefined)
    const detail =
      !moved && (!candidate?.release || candidate.release === revision) ? candidate : undefined
    const checked = query.error ? query.errorUpdatedAt : query.dataUpdatedAt
    const mismatch = (i === 2 && !holderList) || (i === 3 && !fresh)
    return {
      signal: ["health", "releaseStatus", "supervision", "restriction"][i],
      status:
        moved || query.error || (mismatch && !query.isFetching)
          ? "unavailable"
          : query.isFetching
            ? "checking"
            : query.data
              ? "received"
              : "unknown",
      checked_locally_at: checked ? new Date(checked).toISOString() : undefined,
      scope: detail?.scope,
      next_action: detail ? nextAction(detail) : undefined,
      telemetry: detail?.telemetry,
      evidence: detail ? "server diagnostic" : "local observation only",
      reference: detail?.reference,
      reason: detail?.reason,
      observed: detail?.observed_at,
      revision: detail?.release,
    }
  })
  return {
    control,
    currentControl,
    canChange,
    software: scoped ? server?.release : undefined,
    attempted,
    protect,
    host,
    history,
    recentHistory,
    limits,
    health,
    notice,
    geo,
    slots,
    holderList,
    readerAge,
    unconfirmed,
    degraded,
    scanSeconds,
    fresh,
    age,
    moved,
    ready,
    submit,
    checkStable,
    discovery,
    result:
      !moved && notice.data && "id" in notice.data && notice.data.id === attempt
        ? result
        : result && !moved
          ? "Earlier request belongs to a different or unavailable offer. Check host status."
          : "",
    archive,
    copy:
      active &&
      ready &&
      !health.isFetching &&
      !health.isPaused &&
      copy?.workspace === workspace &&
      copy?.revision === revision
        ? copy
        : undefined,
    message,
    discard: () => setCopy(undefined),
    cancel: () => cancel.current?.abort(),
    recheck: () => {
      if (!geo.isFetching) {
        refresh.current = true
        void geo.refetch()
      }
    },
    summary: {
      service: "polysia-app",
      workspace: moved ? undefined : workspace,
      revision: moved ? undefined : revision,
      application_ready: scoped ? server?.ready : undefined,
      public_reads:
        scoped && !moved && limits.state
          ? {
              reason: limits.state.reason,
              held: limits.state.held,
              unresolved: limits.state.unresolved,
              timing:
                "Attempts and retries count starts. HTTP outcomes count completions in each window, including earlier starts. Verified deliveries are separate.",
              effective: limits.state.effective,
              revision: limits.state.revision,
              applied: limits.state.applied,
              spent: limits.state.spent,
              reserved_units: limits.state.reserved_units,
              protected_spent: limits.state.protected_spent,
              active: limits.state.outstanding,
              observed_ms: limits.state.observed_ms,
              requested: limits.state.requested,
              next_unit_ms: limits.state.next_unit_ms,
              window_ms: limits.state.window_ms,
              routes: limits.state.routes,
              deliveries: limits.state.deliveries,
            }
          : undefined,
      reader_slots_in_use: holderList?.occupied,
      readers_observed_at: holderList?.observed_ms,
      readers_elapsed_ms: readerAge === undefined ? undefined : Math.ceil(readerAge),
      worker_progress: "Verify privately on the host",
      evidence,
    },
  }
}
export type OperationsState = ReturnType<typeof useOperations>

export function useHostObservation() {
  const query = useQuery({
    enabled: false,
    queryKey: ["host-details"],
    gcTime: 0,
    queryFn: ({ signal }) => hostDetails(signal),
    retry: false,
  })
  const current = useCurrent(query.data?.validUntil)
  return {
    data: current && !query.error && !query.isFetching ? query.data : undefined,
    unavailable: query.data?.observed === null,
    expired: !!query.data?.observed && !current,
    error: query.error,
    isFetching: query.isFetching,
    refetch: query.refetch,
  }
}
