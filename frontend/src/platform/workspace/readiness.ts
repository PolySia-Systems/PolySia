import { health, recentDiagnostics } from "@/generated/api/sdk.gen"
import { policy, ReadError, UnreadyWorkspace } from "@/platform/transport/client"
import { snapshot } from "@/platform/transport/session"

export async function readiness(signal: AbortSignal) {
  try {
    const { data, response } = await health(policy(signal))
    const session = snapshot()
    if (
      (session.active &&
        (response.headers.get("X-PolySia-Installation") !== session.target ||
          data.release.version !== session.version)) ||
      data.matching === "unavailable" ||
      data.core_ready === false ||
      data.diagnostic.scope !== "health" ||
      data.diagnostic.reason !== "ok" ||
      data.diagnostic.reference !== response.headers.get("X-PolySia-Reference") ||
      (data.diagnostic.release && data.diagnostic.release !== data.release.source_revision)
    )
      throw new ReadError("This service could not be verified.")
    return data
  } catch (error) {
    if (
      error instanceof UnreadyWorkspace &&
      (!error.state.diagnostic.release ||
        error.state.release.source_revision === error.state.diagnostic.release)
    )
      return error.state
    throw error
  }
}

export const historyQuery = {
  queryKey: ["recent-diagnostics"] as const,
  queryFn: async ({ signal }: { signal: AbortSignal }) => {
    const started = performance.now()
    const { data } = await recentDiagnostics(policy(signal))
    return { ...data, validUntil: started + Math.min(data.notification_valid_ms, 30000) }
  },
  retry: false,
  staleTime: 30000,
}
