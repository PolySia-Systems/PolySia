import { createContext, useSyncExternalStore } from "react"
import { useQuery, useQueryClient, type QueryClient } from "@tanstack/react-query"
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

// A directory read may report an outstanding order before the slower overview.
// Hold only a change marker. Discard an overlapping negative response.
const evidence = new WeakMap<QueryClient, object>()
type Attention = Awaited<ReturnType<typeof api.outstanding>>
function unresolved(): Attention {
  return { pending: true, readDeadline: undefined, validUntil: 0 }
}
export async function readAttention(client: QueryClient, signal: AbortSignal) {
  const prior = evidence.get(client)
  const result = await api.outstanding(signal)
  return !result.pending && prior !== evidence.get(client) ? unresolved() : result
}
export function useDirectory() {
  const client = useQueryClient()
  return useQuery({
    queryKey: ["connections"],
    queryFn: async ({ signal }) => {
      const scope = await api.offers(signal)
      if (!signal.aborted && (scope.outstanding?.length || scope.more_outstanding)) {
        evidence.set(client, {})
        const key = ["order-attention"]
        if (!client.getQueryData<Attention>(key)?.pending)
          client.setQueryData<Attention>(key, unresolved())
      }
      return scope
    },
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
