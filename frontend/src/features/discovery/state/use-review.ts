import { useQuery } from "@tanstack/react-query"
import { reviewBuyers } from "../data/review"
import type { Board } from "../model/markets"

export type BuyerReview = Awaited<ReturnType<typeof reviewBuyers>>
export function useReview(
  sample: NonNullable<Board["discovery"]>,
  addresses: string[],
  cycle?: number,
  enabled = true
) {
  return useQuery({
    queryKey: ["discovery", "review", sample.publication, addresses, cycle],
    queryFn: ({ signal }) => reviewBuyers(sample, addresses, signal, cycle),
    gcTime: 0,
    staleTime: Infinity,
    retry: false,
    enabled,
    refetchOnWindowFocus: false,
    refetchOnReconnect: false,
  })
}
