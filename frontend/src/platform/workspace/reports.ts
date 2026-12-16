import { useSyncExternalStore, useState } from "react"
import { onlineManager } from "@tanstack/react-query"

// A query may pause before a request is attempted. A cached success is then historical.
export function useReportOffline() {
  return useSyncExternalStore(
    onlineManager.subscribe,
    () => !navigator.onLine || !onlineManager.isOnline()
  )
}

// Keep the mounted report visible across a changed query key and a failed replacement.
// The query still owns freshness and retries. The displayed object carries its own scope.
export function useVerifiedReport<T extends object>(id: string, value: T | undefined) {
  const [shown, show] = useState<{ id: string; value: T }>()
  if (value && (shown?.id !== id || shown.value !== value)) show({ id, value })
  return value ?? (shown?.id === id ? shown.value : undefined)
}
