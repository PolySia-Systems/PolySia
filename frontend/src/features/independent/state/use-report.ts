export { usePage, type Browse } from "@/platform/workspace/paging"
export { useReportOffline } from "@/platform/workspace/reports"
import { useVerifiedReport } from "@/platform/workspace/reports"
import { workspaceQuery } from "@/platform/workspace/query"
import { queryOptions, useQuery } from "@tanstack/react-query"
import type { Interval } from "@/domain/interval"
import { directory, report } from "../data/reads"
export type Report = Awaited<ReturnType<typeof report>>
export type Snapshot = import("@/generated/api/types.gen").RunResponse
export type Entry = Report["journal"][number]
export function useDirectory(cursor?: string) {
  return useQuery({
    queryKey: ["runs", cursor],
    queryFn: ({ signal }) => directory(signal, cursor),
    retry: false,
    staleTime: 0,
  })
}
function reportQuery(id: string, dates?: Interval) {
  const lifetime = ["runExport", id, undefined] as const
  return queryOptions({
    queryKey: dates ? ["runExport", id, dates] : lifetime,
    queryFn: ({ signal, client }): Promise<Report> =>
      report(
        signal,
        id,
        dates,
        client
          .getQueryData(workspaceQuery.queryKey)
          ?.linked_runs.find((link) => link.run_id === id),
        () => client.getQueryData<Report>(lifetime),
        () => client.fetchQuery(reportQuery(id))
      ),
    retry: false,
    staleTime: 0,
  })
}
export function useReport(id: string, dates?: Interval, enabled = true) {
  const query = useQuery({
    ...reportQuery(id, dates),
    enabled,
    refetchOnWindowFocus: "always",
    refetchOnReconnect: "always",
    refetchInterval: (query) =>
      enabled &&
      !dates &&
      query.state.data &&
      !("period" in query.state.data) &&
      query.state.data.state.supervised
        ? 30000
        : false,
  })
  return { query, lastVerified: useVerifiedReport(id, query.data) }
}
