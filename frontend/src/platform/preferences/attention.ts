import { useSyncExternalStore } from "react"
import { historyQuery } from "@/platform/workspace/readiness"
import { readers } from "@/platform/workspace/readers"
import { useRuntime, useSession } from "./session"
import { useQuery } from "@tanstack/react-query"
import { useCurrent, useDirectory, useSection } from "@/platform/workspace/use-directory"
import { scopeLost, type Access, outstanding, readControl } from "@/platform/workspace/connections"

export { useCurrent }
export type AccountWork = NonNullable<
  NonNullable<Awaited<ReturnType<typeof outstanding>>["snapshot"]>["work"]
>[number]

function observeNetwork(wake: () => void) {
  window.addEventListener("offline", wake)
  window.addEventListener("online", wake)
  return () => {
    window.removeEventListener("offline", wake)
    window.removeEventListener("online", wake)
  }
}

export function useOrderAttention(observe = false) {
  return useQuery({
    queryKey: ["order-attention"],
    queryFn: ({ signal }) => outstanding(signal),
    refetchInterval: (q) => (observe && (!q.state.error || q.state.data?.pending) ? 25000 : false),
    retry: false,
    gcTime: 0,
    refetchOnWindowFocus: "always",
    refetchOnReconnect: "always",
  })
}

export function useOverviewAccounts(selected: string | null) {
  const directory = useDirectory()
  const online = useSyncExternalStore(observeNetwork, () => navigator.onLine)
  const scope = directory.isError || directory.isPaused || !online ? undefined : directory.data
  const row = scope?.accounts.find((a) => a.wallet === selected)
  const fresh = useCurrent(row?.deadline)
  return { scope, row, readable: fresh && row?.status === "readable" && !row.paused }
}

export function useOverviewFunds(lifetime: string, row: Access) {
  const cash = useSection(lifetime, row, "funds", true)
  const positions = useSection(lifetime, row, "positions", true)
  const freshCash = useCurrent(cash.data?.validUntil)
  const freshPositions = useCurrent(positions.data?.validUntil)
  const blocked =
    !navigator.onLine || [cash, positions].some((q) => q.isPaused || scopeLost(q.error))
  return {
    cash: !blocked && freshCash && !cash.error ? cash.data : undefined,
    held: !blocked && freshPositions && !positions.error ? positions.data : undefined,
    blocked,
    checking: cash.isPending || positions.isPending,
  }
}

export function useAlertHistory() {
  const status = useQuery(historyQuery)
  const current = useCurrent(status.data?.validUntil)
  const online = useSyncExternalStore(observeNetwork, () => navigator.onLine)
  const alerts = online && current && !status.error ? status.data?.notifications : undefined
  return { status, alerts, online }
}

export function useOverview() {
  const attention = useOrderAttention(true)
  const session = useSession()
  const runtime = useRuntime(session.active)
  const { status, alerts, online } = useAlertHistory()
  const supervised = useQuery(readers)
  const scansCurrent = useCurrent(supervised.data && supervised.data.requested + 30000)
  // The account owner can be unavailable even while installation holds remain readable.
  const control = useQuery({
    queryKey: ["send-control"],
    queryFn: ({ signal }) => readControl(signal),
    enabled: attention.isError,
    refetchInterval: 60000,
    retry: false,
    gcTime: 0,
    refetchOnWindowFocus: "always",
    refetchOnReconnect: "always",
  })
  const checking = attention.isFetching || (attention.isError && control.isFetching)
  const current = useCurrent(attention.data?.validUntil)
  const record =
    !online || attention.isError || attention.isPaused || !current ? undefined : attention.data
  const controlCurrent = useCurrent(control.data?.validUntil)
  const fallback =
    online &&
    controlCurrent &&
    attention.isError &&
    !checking &&
    !control.isError &&
    !control.isPaused
      ? control.data
      : undefined
  const scans =
    online &&
    scansCurrent &&
    !supervised.error &&
    supervised.data?.workspace === runtime.data?.environment
      ? supervised.data
      : undefined
  return {
    record,
    pendingUnverified: !record && !!attention.data?.pending,
    fallback,
    checking,
    alerts,
    scans,
    session,
    connections: record?.snapshot?.connections,
    async refresh() {
      const tasks = [attention.refetch(), status.refetch(), supervised.refetch()]
      if (attention.isError) await Promise.all([...tasks, control.refetch()])
      else await Promise.all(tasks)
    },
  }
}
