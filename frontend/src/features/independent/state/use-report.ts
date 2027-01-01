export { usePage, type Browse } from "@/platform/workspace/paging"
export { useReportOffline } from "@/platform/workspace/reports"
import { useVerifiedReport } from "@/platform/workspace/reports"

import { useQuery } from "@tanstack/react-query"
import type { Interval } from "@/domain/interval"
import { directory, reportQuery, runsKey, type Report } from "@/platform/workspace/independent"
export type { Report }
export type Snapshot = import("@/generated/api/types.gen").RunResponse
export type Entry = Report["journal"][number]
export function useDirectory(cursor?: string) {
  return useQuery({
    queryKey: runsKey(cursor),
    queryFn: ({ signal }) => directory(signal, cursor),
    retry: false,
    staleTime: 0,
  })
}
export function useReport(id: string, dates?: Interval, enabled = true) {
  const query = useQuery({
    ...reportQuery(id, dates),
    select: (verified) => verified.raw,
    enabled,
    refetchOnWindowFocus: "always",
    refetchOnReconnect: "always",
    refetchInterval: (query) =>
      enabled &&
      !dates &&
      query.state.data &&
      !("period" in query.state.data.raw) &&
      query.state.data.raw.state.supervised
        ? 30000
        : false,
  })
  return {
    query,
    lastVerified: useVerifiedReport(JSON.stringify([id, dates?.from, dates?.through]), query.data),
  }
}
