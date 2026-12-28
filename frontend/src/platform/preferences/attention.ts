import { useQuery } from "@tanstack/react-query"
import { outstanding } from "@/platform/workspace/connections"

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
