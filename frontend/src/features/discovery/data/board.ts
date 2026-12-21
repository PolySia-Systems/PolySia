import { exploreBoard as callExploreBoard, exploreSample } from "@/generated/api/sdk.gen"
import type { Board } from "../model/markets"
import { defaultScope } from "../model/scope"
import { policy, ReadError } from "@/platform/transport/client"
import { validDefinitions, validStanding, validOrigin } from "@/domain/ranking"
import { type Page } from "../model/scope"

export async function findTraders(): Promise<Board> {
  const {
    data: { ranked, ...discovery },
  } = await exploreSample({ ...policy(undefined, 40000) })
  const { basis, buyers } = discovery
  checkRanking(ranked, defaultScope("all"))
  const [all, week] = basis.boards
  if (
    ranked.stale ||
    basis.boards.length !== 2 ||
    all.period !== "all" ||
    week.period !== "week" ||
    all.observed_at !== ranked.observed_at ||
    all.size < ranked.rows.length ||
    !week.size ||
    basis.additional > basis.buyers ||
    basis.buyers > basis.participants ||
    buyers.length > basis.additional ||
    buyers.some((b) => b.events < 1 || !b.event.trim() || b.address !== b.address.toLowerCase()) ||
    new Set([...ranked.rows, ...buyers].map((r) => r.address)).size !==
      ranked.rows.length + buyers.length
  )
    throw new ReadError("The sources disagree. Check the sample again before choosing a wallet.")
  const entries = buyers.map(({ address, name }) => ({
    address,
    name,
    rank: null,
    pnl: null,
    volume: null,
  }))
  const [leader, ...others] = ranked.rows
  return { ...ranked, discovery, rows: leader ? [leader, ...entries, ...others] : entries }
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
