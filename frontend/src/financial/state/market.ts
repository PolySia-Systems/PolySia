import { useQuery } from "@tanstack/react-query"
import { loadRules, type Identity } from "@/platform/workspace/market"
export type { Identity } from "@/platform/workspace/market"

export function useRules(identity: Identity, outcome: string) {
  return useQuery({
    queryKey: ["rules", identity, outcome],
    queryFn: ({ signal }) => loadRules(identity, outcome, signal),
    staleTime: 30000,
  })
}
