import { useSyncExternalStore } from "react"
import { useQuery } from "@tanstack/react-query"
import { useCurrent, useDirectory, useSection } from "@/platform/workspace/use-directory"
import { scopeLost, type Access, outstanding, readControl } from "@/platform/workspace/connections"

function observeNetwork(wake: () => void) {
  window.addEventListener("offline", wake)
  window.addEventListener("online", wake)
  return () => {
    window.removeEventListener("offline", wake)
    window.removeEventListener("online", wake)
  }
}

export function useOrderAttention() {
  return useQuery({
    queryKey: ["account-section", "attention"],
    queryFn: ({ signal }) => outstanding(signal),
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

export function useOverview() {
  const attention = useOrderAttention()
  const online = useSyncExternalStore(observeNetwork, () => navigator.onLine)
  // The account owner can be unavailable even while installation holds remain readable.
  const control = useQuery({
    queryKey: ["send-control"],
    queryFn: ({ signal }) => readControl(signal),
    enabled: attention.isError,
    retry: false,
    gcTime: 0,
    refetchOnWindowFocus: "always",
    refetchOnReconnect: "always",
  })
  const checking = attention.isFetching || (attention.isError && control.isFetching)
  const record =
    !online || attention.isError || attention.isPaused || checking ? undefined : attention.data
  const fallback =
    online && attention.isError && !checking && !control.isError && !control.isPaused
      ? control.data
      : undefined
  return { record, fallback, checking, refresh: attention.refetch }
}
