import { useState } from "react"
import { copyReadings, type OutcomesByWallet } from "../model/columns"
import { useQuery } from "@tanstack/react-query"
import { workspaceQuery } from "@/platform/workspace/query"
import { reportQuery, matchingTerms } from "@/platform/workspace/independent"
import { type completedDays } from "@/domain/follower"
import type { Market } from "../model/markets"
export type Dates = ReturnType<typeof completedDays>
function useClosed(address: string, dates?: Dates) {
  const records = useQuery({ ...workspaceQuery, select: (w) => w.linked_runs })
  const runs =
    dates &&
    records.data?.filter(
      (r) => r.address === address && r.source === "public" && r.start_ms < Date.parse(dates.from)
    )
  const link = runs?.length === 1 && !records.error ? runs[0] : undefined
  const query = useQuery({
    ...reportQuery(link?.run_id ?? "", dates),
    enabled: !!link,
    refetchOnWindowFocus: false,
    refetchOnReconnect: false,
  })
  const { raw: report, days, facts } = query.data ?? {}
  if (!link || !dates)
    return {
      retry: records.error ? () => records.refetch() : undefined,
      gap: records.error
        ? "Run directory unavailable"
        : runs?.length
          ? "Several runs match. Inspect their terms in Independent."
          : "No linked public run covering these dates.",
    }
  if (
    !report ||
    !("period" in report) ||
    report.run !== link.run_id ||
    report.config.leader !== address ||
    report.config.start_ms !== link.start_ms ||
    report.period.start_ms !== Date.parse(dates.from) ||
    report.period.end_exclusive_ms !== Date.parse(dates.through) + 86400000 ||
    report.config.draft?.id !== link.draft_id ||
    report.config.draft.revision !== link.draft_revision
  )
    return query.isFetching || records.isFetching
      ? { gap: "Checking the simulation…" }
      : { gap: "A matching report could not be verified.", retry: () => query.refetch() }
  if (query.isError || query.isPaused || query.isFetching || records.isFetching)
    return {
      days,
      gap:
        query.isFetching || records.isFetching
          ? "Checking the simulation… Earlier daily evidence only."
          : "Report unavailable. Earlier daily evidence only.",
      retry: query.isFetching ? undefined : () => query.refetch(),
    }
  if (report.period.equity.boundaries.at(-1)?.at_ms !== report.period.end_exclusive_ms)
    return {
      days: days?.slice(0, -1),
      gap: "Closing receipt unavailable. Check the last UTC boundary.",
      retry: () => query.refetch(),
    }
  return facts
    ? { facts, report, days }
    : {
        days,
        report,
        gap:
          days?.find((d) => d.gap)?.gap ??
          "The 14 days need verified coverage, closed balances and filled orders.",
        retry: () => query.refetch(),
      }
}

export function useFollowerPair(addresses: string[], family?: Market) {
  const supported =
    family === "predictions" && addresses.length === 2 && addresses[0] !== addresses[1]
  const [requested, request] = useState<{ addresses: string[]; dates: Dates }>()
  const dates =
    requested && supported && addresses.every((a) => requested.addresses.includes(a))
      ? requested.dates
      : undefined
  if (requested && !dates) request(undefined)
  const left = useClosed(addresses[0], dates)
  const right = useClosed(addresses[1], dates)
  const compatible =
    !!left.report &&
    !!right.report &&
    left.report.run !== right.report.run &&
    left.report.config.leader !== right.report.config.leader &&
    left.report.period.start_ms === right.report.period.start_ms &&
    left.report.period.end_exclusive_ms === right.report.period.end_exclusive_ms &&
    matchingTerms(left.report.config, right.report.config)
  const results: OutcomesByWallet = new Map()
  if (dates)
    for (const [index, result] of [left, right].entries()) {
      if (result.facts)
        results.set(
          addresses[index],
          copyReadings(
            result.facts,
            dates.from +
              " – " +
              dates.through +
              " UTC · " +
              result.report.run +
              " · journal " +
              result.report.period.journal_through_seq
          )
        )
    }
  return {
    left,
    right,
    dates,
    results,
    compatible,
    reset: () => request(undefined),
    check: (proposed: Dates) => {
      if (supported && !dates) request({ addresses, dates: proposed })
    },
  }
}
export type FollowerPair = ReturnType<typeof useFollowerPair>
