import { useQuery } from "@tanstack/react-query"
import { outstanding, readControl } from "@/platform/workspace/connections"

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

export function useOverview() {
  const attention = useOrderAttention()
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
  const record = attention.isError || attention.isPaused || checking ? undefined : attention.data
  const fallback =
    attention.isError && !checking && !control.isError && !control.isPaused
      ? control.data
      : undefined
  return { record, fallback, checking, refresh: attention.refetch }
}
