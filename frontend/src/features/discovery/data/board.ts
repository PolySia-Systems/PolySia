import { isBoard } from "@/generated/contracts.cjs"
import { read, ReadError } from "@/platform/transport/read"
import { hasVolume, metricKeys } from "@/features/discovery/model/markets"
import { search, type Page } from "../model/scope"
export async function fetchBoard(page: Page, signal: AbortSignal) {
  const board = await read("/api/explore-board?" + search(page), isBoard, signal).catch((error) => {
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
  const { family, category, sort, period, cursor } = page
  const id = family + (category ? "." + category : "")
  const next = board.next_cursor
  if (
    !Number.isFinite(Date.parse(board.observed_at)) ||
    (board.provider_at !== null && !Number.isFinite(Date.parse(board.provider_at))) ||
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
