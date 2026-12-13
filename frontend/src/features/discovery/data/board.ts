import { instant } from "@/domain/instant"
import * as boardOperation from "@/generated/exploreBoard.cjs"
import { read, ReadError } from "@/platform/transport/read"
import { hasVolume, metricKeys } from "@/features/discovery/model/markets"
import { type Page } from "../model/scope"
export async function fetchBoard(page: Page, signal: AbortSignal) {
  const { category: topic, ...rest } = page
  const board = await read(
    boardOperation,
    { query: topic ? { ...rest, category: topic } : rest },
    signal
  ).catch((error) => {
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
  board: import("../model/markets").Board | import("@/generated/exploreWallet.cjs").Result,
  page: Page
) {
  const { family, category, sort, period, cursor } = page
  const id = family + (category ? "." + category : "")
  const next = "next_cursor" in board ? board.next_cursor : null
  if (
    instant(board.observed_at) === undefined ||
    (board.provider_at !== null && instant(board.provider_at) === undefined) ||
    family !== board.family ||
    category !== (board.category ?? null) ||
    sort !== board.sort ||
    period !== board.period ||
    !board.source.trim() ||
    !board.coverage.trim() ||
    !metricKeys.every((key) => {
      const def = board.definitions[key]
      return (
        def.id === id + "." + key + "." + period + ".v1" && def.unit.trim() && def.meaning.trim()
      )
    }) ||
    board.definitions.pnl.unit !== (family === "perps" ? "USD" : "USDC") ||
    board.definitions.volume.unit !==
      (family === "perps" ? "USD notional" : !hasVolume(family) ? "unavailable" : "shares") ||
    board.rows.some(
      (r) =>
        (r.rank !== null && (!Number.isSafeInteger(r.rank) || r.rank < 1)) ||
        (r.volume !== null && (!hasVolume(family) || r.volume.startsWith("-")))
    ) ||
    new Set(board.rows.map((r) => r.address)).size !== board.rows.length ||
    (board.total !== null &&
      (!Number.isSafeInteger(board.total) || board.total < board.rows.length)) ||
    (next !== null && (next === cursor || !board.rows.length || !/^[ -~]{1,4096}$/.test(next)))
  )
    throw new ReadError("These results do not match the requested ranking. Refresh to check again.")
  return board
}
