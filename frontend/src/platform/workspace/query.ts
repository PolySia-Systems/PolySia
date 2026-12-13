import { queryOptions } from "@tanstack/react-query"
import { isWorkspace, type ResearchWorkspace } from "@/generated/contracts.cjs"
import { read, ReadError } from "@/platform/transport/read"

export type { ResearchWorkspace }

// Validate once before publishing the complete revision to every observer.
export const workspaceQuery = queryOptions({
  queryKey: ["workspace"] as const,
  queryFn: async ({ signal }) => {
    const data = await read("/api/workspace", isWorkspace, signal)
    try {
      new Intl.DateTimeFormat("en", { timeZone: data.preferences.time_zone })
    } catch {
      throw new ReadError("The saved time zone is unavailable in this browser.")
    }
    return data
  },
  staleTime: 0,
  refetchOnWindowFocus: true,
  refetchOnReconnect: true,
  retryOnMount: false,
})
