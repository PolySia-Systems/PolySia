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
export function missingReceipt(error: unknown) {
  return error instanceof ReadError && error.status === 404 && !!error.diagnostic
}
export type Ledger = SearchHistoryResponse
function transitions(data: Ledger, before: Ledger | undefined, submitted?: Command) {
  const grant = data.history.find((r) => r.search === data.selected)
  if (!grant || !before) return !submitted || submitted.action === "start"
  const prior = before.history.find((r) => r.search === grant.search)
  if (!prior) return !submitted || submitted.action === "start"
  if (
    grant.units !== prior.units ||
    grant.minutes !== prior.minutes ||
    grant.cycles !== prior.cycles ||
    grant.expires_ms !== prior.expires_ms ||
    grant.used < prior.used ||
    grant.completed < prior.completed ||
    grant.generation < prior.generation ||
    data.now_ms < before.now_ms ||
    (grant.generation === prior.generation && grant.ceiling !== prior.ceiling) ||
    (prior.phase === "stopped" && grant.phase !== "stopped") ||
    (prior.available && !grant.available && grant.phase !== "stopped")
  )
    return false
  if (!submitted || submitted.action === "start") return true
  if (
    !prior.current ||
    prior.generation !== submitted.generation ||
    prior.search !== submitted.search ||
    before.lifetime !== submitted.lifetime ||
    grant.generation <= prior.generation
  )
    return false
  if (submitted.action === "limit")
    return (
      grant.ceiling === submitted.ceiling &&
      (grant.generation > prior.generation + 1 || grant.phase === "paused")
    )
  if (submitted.action === "stop")
    return grant.phase === "stopped" && grant.ceiling === prior.ceiling
  return (
    grant.ceiling === prior.ceiling &&
    (grant.generation > prior.generation + 1 || grant.phase === "ready")
  )
}
function history(
  data: SearchHistoryResponse,
  reference?: string,
  submitted?: Command,
  before?: Ledger
) {
  const selected = data.history.find((r) => r.search === data.selected)
  const command = data.request
  if (
    !!reference !== !!selected ||
    !!reference !== !!command ||
    !!reference !== !!data.selected ||
    !!data.sample !== !!selected?.available ||
    data.history.some(
      (r) =>
        r.used < 0 ||
        r.used > r.units ||
        r.completed > r.cycles ||
        r.completed < 0 ||
        r.units < 3 ||
        r.units > 12 ||
        r.ceiling < 0 ||
        r.ceiling > r.units ||
        (r.resumable && r.used >= r.ceiling) ||
        r.minutes < 1 ||
        r.minutes > 30 ||
        ![1, 2].includes(r.cycles) ||
        r.expires_ms - data.now_ms > r.minutes * 60000 ||
        (r.phase !== "stopped" && r.available !== r.completed > 0) ||
        (r.resumable &&
          (!r.current ||
            r.phase !== "paused" ||
            r.completed >= r.cycles ||
            r.expires_ms <= data.now_ms))
    ) ||
    new Set(data.history.map((r) => r.search)).size !== data.history.length
  )
    throw new ReadError("Check search history before continuing.")
  if (selected && command) {
    // Two starts may share one grant. The operation has its own immutable
    // reference, while a later stop/resume must name that exact shared job.
    if (
      command.reference !== reference ||
      !transitions(data, before, submitted) ||
      (command.action === "start"
        ? selected.units !== command.units ||
          selected.cycles !== command.cycles ||
          selected.minutes !== command.minutes
        : selected.search !== command.search) ||
      (submitted
        ? !selected.current ||
          data.lifetime !== submitted.lifetime ||
          Object.entries(submitted).some(([key, value]) => Reflect.get(command, key) !== value)
        : selected.search !== reference || command.action !== "start") ||
      (selected.current && command.lifetime !== data.lifetime)
    )
      throw new ReadError("Search receipt mismatch. Check the original request.")
  }
  const historical =
    !!selected &&
    (!selected.current || selected.phase === "stopped" || selected.expires_ms <= data.now_ms)
  return {
    data,
    historical,
    board: data.sample && !historical ? sampleBoard(data.sample) : undefined,
  }
}
export async function savedSearch(
  reference?: string,
  signal?: AbortSignal,
  submitted?: Command,
  before?: Ledger
) {
  const result = await searchHistory({ ...policy(signal), query: reference ? { reference } : {} })
  return history(result.data, reference, submitted, before)
}
export async function findTraders(body: Command, before?: Ledger) {
  const { data } = await exploreSample({ ...policy(undefined, 40000), body })
  return history(data, body.reference, body, before)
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
