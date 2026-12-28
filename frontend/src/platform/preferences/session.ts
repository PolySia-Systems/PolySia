import { useQuery } from "@tanstack/react-query"
import { readiness } from "@/platform/workspace/readiness"
import { useSyncExternalStore } from "react"
import { snapshot, subscribe } from "@/platform/workspace/access"
export { enter, exitWorkspace } from "@/platform/workspace/access"

export function useSession() {
  return useSyncExternalStore(subscribe, snapshot)
}

export function useRuntime(active: boolean) {
  return useQuery({
    queryKey: ["health"],
    queryFn: ({ signal }) => readiness(signal),
    enabled: active,
    retry: false,
    staleTime: 30000,
    refetchOnWindowFocus: "always",
    refetchOnReconnect: "always",
  })
}
