import { rankingLabel, search, type Page } from "../model/scope"
import { evidenceSource, traderIdentities, type Board } from "../model/markets"
import type { PeriodDays } from "../model/columns"
import { compatible, type Selection } from "./comparison"

export type Plot = "copy" | "leader"
export type ReplayOptions = { plot: Plot; omit: boolean }
export type Group = ReplayOptions & {
  key: string
  title: string
  detail: string
  url: string
  picks: Selection["picks"]
  period?: PeriodDays | "full"
}

export function comparisonGroup(
  picks: Selection["picks"],
  page: Page,
  tablePeriod: PeriodDays | "full" | undefined,
  options: ReplayOptions
): Group {
  const first = picks[0].board
  const buyers = !!first.discovery
  const period = buyers ? tablePeriod : undefined
  const url = buyers ? "?source=buyers" : "?" + search(page)
  const source = evidenceSource(first, picks[0].row.address)
  const scope = buyers ? source.source : rankingLabel(first)
  const names = traderIdentities(picks.map(({ row }) => row))
  const { plot, omit } = options
  return {
    key: JSON.stringify([
      buyers ? "buyers" : search({ ...page, cursor: undefined }),
      picks.map(({ row, board }) => [
        row.address,
        board.source_id,
        board.source_version,
        board.observed_at,
        board.provider_at,
        board.discovery?.publication,
      ]),
      period,
      plot,
      omit,
    ]),
    title: picks.map(({ row }) => names.name(row)).join(" · "),
    detail: [
      scope,
      period && (period === "full" ? "Table · Full replay" : "Table · " + period + "D"),
      first.family === "predictions" &&
        (plot === "leader"
          ? "Requested chart · Trader history"
          : "Requested chart · 14 completed UTC days" + (omit ? " · Exclude each best day" : "")),
      "Picks only · Check evidence on open",
      source.observed_at,
    ]
      .filter(Boolean)
      .join(" · "),
    url,
    picks,
    period,
    plot,
    omit,
  }
}

// Never silently apply an old selection to a newer observation or another publication.
export function restorePicks(group: Group, current: Board) {
  if (current.stale) return
  const resolved: Selection["picks"] = []
  for (const { row, board } of group.picks) {
    if (
      !compatible(board, current) ||
      board.stale ||
      board.sort !== current.sort ||
      board.observed_at !== current.observed_at ||
      board.provider_at !== current.provider_at ||
      board.source !== current.source ||
      board.discovery?.basis.observed_at !== current.discovery?.basis.observed_at ||
      board.discovery?.revision !== current.discovery?.revision ||
      board.discovery?.publication.reference !== current.discovery?.publication.reference ||
      board.discovery?.publication.cycle !== current.discovery?.publication.cycle ||
      board.discovery?.publication.revision !== current.discovery?.publication.revision
    )
      return
    const live = current.rows.find((r) => r.address === row.address)
    if (
      live &&
      evidenceSource(board, row.address).source !== evidenceSource(current, row.address).source
    )
      return
    // Ranking and buyer pages retain their own receipts within this exact observation.
    resolved.push(live ? { row: live, board: current } : { row, board })
  }
  return resolved
}
