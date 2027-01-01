import { useQuery } from "@tanstack/react-query"
import { readiness } from "@/platform/workspace/readiness"
import { useSyncExternalStore } from "react"
import { snapshot, subscribe, activeSessions } from "@/platform/workspace/access"
export {
  enter,
  exitWorkspace,
  endSession,
  lockThisTab,
  type SessionItem,
} from "@/platform/workspace/access"

export function useSession() {
  return useSyncExternalStore(subscribe, snapshot)
}

export function useRuntime(active: boolean) {
  return useQuery({
    queryKey: ["health"],
    queryFn: ({ signal }) => readiness(signal),
    enabled: active,
    retry: false,
    staleTime: 60000,
    refetchOnWindowFocus: "always",
    refetchOnReconnect: "always",
  })
}

export function useSessionList() {
  const session = useSession()
  return useQuery({
    queryKey: ["owner-sessions", session.target],
    enabled: session.active,
    queryFn: ({ signal }) => activeSessions(signal),
    retry: false,
    gcTime: 0,
    refetchOnWindowFocus: "always",
    refetchOnReconnect: "always",
  })
}
