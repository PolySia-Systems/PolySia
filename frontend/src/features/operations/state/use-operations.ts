import { useEffect, useRef, useState } from "react"
import { useQuery } from "@tanstack/react-query"
import { useAction, refused } from "@/platform/workspace/action"
import { readers } from "@/platform/workspace/readers"
import { readiness, release, request, locationCheck, diagnostic } from "../data/status"
import { transfer } from "../data/transfer"

export function useOperations() {
  const [tick, update] = useState(() => performance.now())
  useEffect(() => {
    const timer = setInterval(() => update(performance.now()), 1000)
    return () => clearInterval(timer)
  }, [])
  const refresh = useRef(false)
  const shared = {
    retry: false,
    refetchOnWindowFocus: "always" as const,
    refetchOnReconnect: "always" as const,
    networkMode: "always" as const,
  }
  const health = useQuery({
    ...shared,
    queryKey: ["health"],
    queryFn: ({ signal }) => readiness(signal),
    refetchInterval: 30000,
  })
  const notice = useQuery({
    ...shared,
    queryKey: ["releaseStatus"],
    queryFn: ({ signal }) => release(signal),
    refetchInterval: 30000,
  })
  const slots = useQuery({ ...readers, refetchInterval: 30000 })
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
  const [identity, bind] = useState(workspace)
  if (workspace && !identity) bind(workspace)
  const moved = !!identity && workspace !== identity
  const ready = !!workspace && !moved && !health.error && health.data?.ready
  const age = geo.data ? Math.max(0, geo.data.age + tick - geo.data.started) : Infinity
  const fresh =
    !!geo.data &&
    !geo.data.stale &&
    !geo.error &&
    !moved &&
    workspace === geo.data.workspace &&
    age < geo.data.valid_seconds * 1000
  const [result, setResult] = useState("")
  const submit = useAction(async (offer: Parameters<typeof request>[0]) => {
    setResult("Requesting this staged revision…")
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
  const [copy, setCopy] = useState<Awaited<ReturnType<typeof transfer>>>()
  const [message, setMessage] = useState("")
  useEffect(() => () => cancel.current?.abort(), [])
  const archive = useAction(async () => {
    const controller = new AbortController()
    cancel.current = controller
    setCopy(undefined)
    setMessage("")
    try {
      const value = await transfer(controller.signal)
      if (!controller.signal.aborted) setCopy(value)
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
  const evidence = [health, notice, slots, geo].map((query, i) => {
    const detail = diagnostic(query.error) ?? (!i && !query.error ? server?.diagnostic : undefined)
    return {
      signal: ["health", "releaseStatus", "supervision", "restriction"][i],
      status: query.error ? "unavailable" : query.data ? "received" : "checking",
      reference: detail?.reference,
      reason: detail?.reason,
      observed: detail?.observed_at,
      revision: detail?.release,
    }
  })
  return {
    health,
    notice,
    geo,
    slots,
    fresh,
    age,
    moved,
    ready,
    submit,
    result,
    archive,
    copy,
    message,
    discard: () => setCopy(undefined),
    cancel: () => cancel.current?.abort(),
    recheck: () => {
      if (!geo.isFetching) {
        refresh.current = true
        void geo.refetch()
      }
    },
    summary: JSON.stringify(
      {
        service: "polysia-app",
        workspace: moved ? undefined : workspace,
        revision: server?.release.source_revision,
        evidence,
      },
      null,
      2
    ),
  }
}
export type OperationsState = ReturnType<typeof useOperations>
