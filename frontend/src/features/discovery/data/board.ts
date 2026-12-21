import {
  exploreBoard as callExploreBoard,
  exploreSample,
  searchHistory,
} from "@/generated/api/sdk.gen"
import type { Board, Sample } from "../model/markets"
import type { ExploreSampleData, SearchHistoryResponse } from "@/generated/api/types.gen"
import { defaultScope } from "../model/scope"
import { policy, ReadError } from "@/platform/transport/client"
import {
  validDefinitions,
  validStanding,
  validOrigin,
  validSample,
  validBuyer,
} from "@/domain/ranking"
import { type Page } from "../model/scope"

export type Command = ExploreSampleData["body"]
function history(data: SearchHistoryResponse, reference?: string) {
  const selected = data.history.find((r) => r.search === data.selected)
  if (
    !!reference !== !!selected ||
    !!data.sample !== !!selected?.available ||
    data.history.some(
      (r) => r.used < 0 || r.used > r.units || r.completed > r.cycles || r.completed < 0
    ) ||
    new Set(data.history.map((r) => r.search)).size !== data.history.length
  )
    throw new ReadError("Check search history before continuing.")
  return { data, board: data.sample ? sampleBoard(data.sample) : undefined }
}
export async function savedSearch(reference?: string, signal?: AbortSignal) {
  const result = await searchHistory({ ...policy(signal), query: reference ? { reference } : {} })
  return history(result.data, reference)
}
export async function findTraders(body: Command) {
  const { data } = await exploreSample({ ...policy(undefined, 40000), body })
  const verified = history(data, body.reference)
  const row = data.history.find((r) => r.search === data.selected)!
  if (
    data.lifetime !== body.lifetime ||
    (body.action === "start"
      ? row.units !== body.units || row.cycles !== body.cycles
      : row.search !== body.search)
  )
    throw new ReadError("Search receipt mismatch. Check the original request.")
  return verified
}
function sampleBoard({ ranked, ...discovery }: Sample): Board {
  const { basis, buyers: returned } = discovery
  checkRanking(ranked, defaultScope("all"))
  const [all] = basis.boards
  if (
    ranked.stale ||
    !validSample(basis) ||
    all.observed_at !== ranked.observed_at ||
    !ranked.rows.length ||
    ranked.rows.length > Math.min(12, all.size) ||
    returned.length > Math.min(12, basis.additional) ||
    new Set([...ranked.rows, ...returned].map((r) => r.address)).size !==
      ranked.rows.length + returned.length
  )
    throw new ReadError("The sources disagree. Check the sample again before choosing a wallet.")
  const buyers = returned.filter((b) => validBuyer(b, basis))
  const entries = buyers.map(({ address, name }) => ({
    address,
    name,
    rank: null,
    pnl: null,
    volume: null,
  }))
  const [leader, ...others] = ranked.rows
  return {
    ...ranked,
    discovery: { ...discovery, buyers, withheld: returned.length - buyers.length },
    rows: leader ? [leader, ...entries, ...others] : entries,
  }
}
export async function fetchBoard(page: Page, signal: AbortSignal) {
  const { category: topic, ...rest } = page
  const { data: board } = await callExploreBoard({
    ...policy(signal),
    query: topic ? { ...rest, category: topic } : rest,
  }).catch((error) => {
    if (error instanceof ReadError) {
      if (error.status === 409)
        throw new ReadError("This page expired. Return to the first page to continue.", 409)
      if (error.status === 400)
        throw new ReadError(
          "The source rejected this request. Check the filters or return to the first page.",
          400
        )
    }
    throw error
  })
  checkRanking(board, page)
  return board
}
export function checkRanking(
  board:
    import("../model/markets").Board | import("@/generated/api/types.gen").ExploreWalletResponse,
  page: Page
) {
  const { family, category, sort, period, cursor } = page
  const next = "next_cursor" in board ? board.next_cursor : null
  if (
    !validOrigin(family, board) ||
    family !== board.family ||
    category !== (board.category ?? null) ||
    sort !== board.sort ||
    period !== board.period ||
    !board.coverage.trim() ||
    !validDefinitions(family, category, period, board.definitions) ||
    board.rows.some((r) => !validStanding(family, r)) ||
    new Set(board.rows.map((r) => r.address)).size !== board.rows.length ||
    (board.total !== null &&
      (!Number.isSafeInteger(board.total) || board.total < board.rows.length)) ||
    (next !== null && (next === cursor || !board.rows.length || !/^[ -~]{1,4096}$/.test(next)))
  )
    throw new ReadError("These results do not match the requested ranking. Refresh to check again.")
  return board
}
