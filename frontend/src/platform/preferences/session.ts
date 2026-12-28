import { useSyncExternalStore } from "react"
import { snapshot, subscribe } from "@/platform/workspace/access"
export { enter, exitWorkspace } from "@/platform/workspace/access"

export function useSession() {
  return useSyncExternalStore(subscribe, snapshot)
}
