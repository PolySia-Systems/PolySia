import { useQuery } from "@tanstack/react-query"
import { reviewBuyers } from "../data/review"
import type { Board } from "../model/markets"

export type BuyerReview = Awaited<ReturnType<typeof reviewBuyers>>
export function useReview(
  sample: NonNullable<Board["discovery"]>,
  addresses: string[],
  cycle?: number | null,
  baseline?: BuyerReview
) {
  return useQuery({
    queryKey: [
      "discovery",
      "review",
      sample.publication,
      addresses,
      cycle === undefined ? "original" : cycle,
    ],
    queryFn: ({ signal }) => reviewBuyers(sample, addresses, signal, cycle ?? undefined, baseline),
    gcTime: 0,
    staleTime: Infinity,
    retry: false,
    enabled: cycle === undefined || (cycle !== null && !!baseline),
    refetchOnWindowFocus: false,
    refetchOnReconnect: false,
  })
}
