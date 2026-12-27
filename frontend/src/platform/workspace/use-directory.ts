import { createContext, useSyncExternalStore } from "react"
import { useQuery } from "@tanstack/react-query"
import { offers, unsupported } from "./connections"

export const ApprovalReference = createContext<{
  subscribe: (listener: () => void) => () => void
  current: (key: string) => string | null
  begin: (key: string, intent: string) => boolean
  resolve: (key: string, intent: string) => void
} | null>(null)

// Read the deadline synchronously on cache hits. Timers only wake the view, never renew evidence.
export function useCurrent(deadline?: number) {
  return useSyncExternalStore(
    (wake) => {
      if (deadline === undefined) return () => {}
      let timer: ReturnType<typeof setTimeout>
      function schedule(end: number) {
        const remaining = end - performance.now()
        if (remaining <= 0) wake()
        else timer = setTimeout(() => schedule(end), Math.min(2147483647, Math.ceil(remaining)))
      }
      schedule(deadline)
      return () => clearTimeout(timer)
    },
    () => deadline !== undefined && performance.now() < deadline
  )
}

export function useDirectory() {
  return useQuery({
    queryKey: ["connections"],
    queryFn: ({ signal }) => offers(signal),
    gcTime: 0,
    retry: false,
    refetchInterval: (query) => (unsupported(query.state.error) ? false : 5000),
  })
}
