import { useSyncExternalStore } from "react"
import { useQuery } from "@tanstack/react-query"
import { useCurrent } from "./use-directory"
import { historyQuery } from "./readiness"

export function observeNetwork(wake: () => void) {
  window.addEventListener("offline", wake)
  window.addEventListener("online", wake)
  return () => {
    window.removeEventListener("offline", wake)
    window.removeEventListener("online", wake)
  }
}

export function useAlertHistory(enabled = true) {
  const status = useQuery({ ...historyQuery, enabled })
  const current = useCurrent(status.data?.validUntil)
  const online = useSyncExternalStore(observeNetwork, () => navigator.onLine)
  const history = online && current && !status.error && !status.isPaused ? status.data : undefined
  return { status, history, alerts: history?.notifications, online }
}
