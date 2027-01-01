import { createContext, useSyncExternalStore } from "react"
import { useQuery } from "@tanstack/react-query"
import * as api from "./connections"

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
    queryFn: ({ signal }) => api.offers(signal),
    gcTime: 0,
    retry: false,
    refetchInterval: (query) => (api.unsupported(query.state.error) ? false : 5000),
  })
}

export function useSection(
  scope: string,
  row: api.Access,
  section: api.Query["section"],
  enabled: boolean,
  page?: api.Query["page"],
  more?: api.Query["more"]
) {
  const query = {
    lifetime: scope,
    revision: row.revision,
    session: row.session,
    wallet: row.wallet,
    section,
    ...(page ? { page } : {}),
    ...(more ? { more } : {}),
  }
  return useQuery({
    enabled,
    queryKey: ["account-section", query, row.signer, row.operation, row.expires],
    queryFn: ({ signal }) => api.section(query, signal, row.expires),
    gcTime: 0,
    retry: false,
    refetchInterval: more ? false : 15000,
    refetchOnWindowFocus: !more,
  })
}

// Preserve only the unresolved bit until a definitive read. An invalidated
// restriction or private order must not survive as current evidence.
export async function refreshAttention(client: import("@tanstack/react-query").QueryClient) {
  const queryKey = ["order-attention"]
  await client.cancelQueries({ queryKey })
  client.setQueryData<Awaited<ReturnType<typeof api.outstanding>>>(
    queryKey,
    (previous) => previous && { pending: previous.pending, readDeadline: undefined, validUntil: 0 }
  )
  await client.invalidateQueries({ queryKey })
}
