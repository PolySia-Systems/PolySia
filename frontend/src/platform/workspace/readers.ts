import { supervision } from "@/generated/api/sdk.gen"
import { policy, ReadError } from "@/platform/transport/client"
import { queryOptions } from "@tanstack/react-query"

export const readers = queryOptions({
  queryKey: ["supervision"],
  retry: false,
  staleTime: 10000,
  refetchOnWindowFocus: "always",
  refetchOnReconnect: "always",
  queryFn: async ({ signal }) => {
    const requested = performance.now()
    const value = (await supervision(policy(signal))).data
    if (
      !value.workspace ||
      !Number.isSafeInteger(value.observed_ms) ||
      new Set(value.holders.map((h) => h.target)).size !== value.holders.length ||
      value.holders.reduce((n, h) => n + h.slots, 0) !== value.occupied ||
      value.holders.some(
        (h) =>
          (h.mode === "independent" && h.slots !== 1) ||
          (h.last_poll_ms !== null &&
            (!Number.isSafeInteger(h.last_poll_ms) || h.last_poll_ms > value.observed_ms))
      )
    )
      throw new ReadError("Reader occupancy is unknown. Check the workspace again.")
    return { ...value, requested }
  },
})
