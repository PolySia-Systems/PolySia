import { useQuery, useQueryClient } from "@tanstack/react-query"
import { workspaceQuery } from "@/platform/workspace/query"
import { reportQuery, type Report, matchingTerms } from "@/platform/workspace/independent"
export { matchingTerms }
import { closedResult, type completedDays } from "@/domain/follower"
export type Dates = ReturnType<typeof completedDays>
export function useClosed(address: string, dates: Dates) {
  const client = useQueryClient()
  const records = useQuery({ ...workspaceQuery, select: (w) => w.linked_runs })
  const runs = records.data?.filter(
    (r) => r.address === address && r.source === "public" && r.start_ms < Date.parse(dates.from)
  )
  const link = runs?.length === 1 && !records.error ? runs[0] : undefined
  const query = useQuery({
    ...reportQuery(link?.run_id ?? "", dates),
    enabled: !!link,
    refetchOnWindowFocus: false,
    refetchOnReconnect: false,
  })
  const report = query.data
  const ledger = link && client.getQueryData<Report>(["runExport", link.run_id, undefined])
  if (!link)
    return {
      gap: records.error
        ? "Run directory unavailable"
        : runs?.length
          ? "Several runs match. Inspect their terms in Independent."
          : "No linked public run covering these dates.",
    }
  if (query.isFetching || records.isFetching) return { gap: "Checking the simulation…" }
  if (
    query.isError ||
    query.isPaused ||
    !report ||
    !("period" in report) ||
    !ledger ||
    report.run !== link.run_id ||
    report.config.leader !== address ||
    report.config.start_ms !== link.start_ms ||
    report.period.start_ms !== Date.parse(dates.from) ||
    report.period.end_exclusive_ms !== Date.parse(dates.through) + 86400000 ||
    report.config.draft?.id !== link.draft_id ||
    report.config.draft.revision !== link.draft_revision
  )
    return { gap: "A matching report could not be verified.", retry: query.refetch }
  if (report.period.equity.boundaries.at(-1)?.at_ms !== report.period.end_exclusive_ms)
    return {
      gap: "Closing receipt unavailable. Check the last UTC boundary.",
      retry: query.refetch,
    }
  const facts = closedResult(report, ledger)
  return facts
    ? { facts, report }
    : {
        gap: "The 14 days need verified coverage, closed balances and filled orders.",
        retry: query.refetch,
      }
}

export type Result = ReturnType<typeof useClosed>
