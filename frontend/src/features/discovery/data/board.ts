import {
  exploreBoard as callExploreBoard,
  exploreSample,
  searchHistory,
} from "@/generated/api/sdk.gen"
import type { Board, Sample } from "../model/markets"
import type { ExploreSampleData, SearchHistoryResponse } from "@/generated/api/types.gen"
import { defaultScope } from "../model/scope"
import { policy, ReadError } from "@/platform/transport/client"
import { identical } from "@/platform/transport/values"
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
type Ledger = SearchHistoryResponse
type Grant = Ledger["history"][number]
type Confirmation = { effect: NonNullable<Ledger["applied"]>; action: Command["action"] }
type Evidence = { grant: Grant; receipt?: Confirmation }
export type SearchState = Ledger & {
  verified: Map<string, Evidence>
  positions: Map<string, number>
  conflicts: { search: string; receipt?: Confirmation }[]
  recent?: string
}

function mismatch(): never {
  throw new ReadError("Search receipt mismatch. Check the original request.")
}

// A receipt is an observation between the submitted view and the latest
// snapshot. Usage may increase in flight but cannot be refunded or reassigned.
type Observation = Grant | Confirmation["effect"]
function inOrder(earlier: Observation, later: Observation) {
  return (
    earlier.search === later.search &&
    earlier.units === later.units &&
    earlier.cycles === later.cycles &&
    earlier.minutes === later.minutes &&
    earlier.expires_ms === later.expires_ms &&
    earlier.generation <= later.generation &&
    earlier.used <= later.used &&
    earlier.completed <= later.completed
  )
}

// Only the server supplies actions. Preserve settled evidence by control ID.
function matchesSnapshot(old: Grant, next: Grant) {
  if (!inOrder(old, next)) return false
  if (old.control !== next.control) return next.generation > old.generation
  if (old.ceiling !== next.ceiling) return false
  return (
    !old.settled ||
    (next.settled &&
      next.generation === old.generation &&
      next.used === old.used &&
      next.completed === old.completed &&
      next.phase === old.phase)
  )
}

export function searchView(data: Ledger, before?: SearchState, submitted?: Command): SearchState {
  const prior = before?.lifetime === data.lifetime ? before : undefined
  const verified = new Map<string, Evidence>()
  const conflicts: SearchState["conflicts"] = []
  const history: Grant[] = []
  const positions = new Map(data.history.map((g, i) => [g.search, data.history.length - i]))
  for (const grant of data.history) {
    const { search, control, actions } = grant
    const old = prior?.verified.get(search)
    if (!control || !actions || (old && grant.current && !matchesSnapshot(old.grant, grant))) {
      if (search === data.selected) mismatch()
      if (old && grant.current) verified.set(search, old)
      conflicts.push({ search, receipt: grant.current ? old?.receipt : undefined })
      continue
    }
    history.push(grant)
    if (!grant.current) continue
    let receipt = old?.receipt
    if (search === data.selected && submitted && data.applied) {
      if (old && !inOrder(old.grant, data.applied)) mismatch()
      if (
        submitted.action !== "start" &&
        (!old ||
          submitted.generation !== old.grant.generation ||
          data.applied.generation !== submitted.generation + 1 ||
          // The operation targets the exact observed generation. Only a
          // running job can have charges in flight at that same revision.
          (old.grant.phase !== "running" &&
            (old.grant.used !== data.applied.used ||
              old.grant.completed !== data.applied.completed)) ||
          (submitted.action !== "limit" && data.applied.ceiling !== old.grant.ceiling))
      )
        mismatch()
      receipt = { effect: data.applied, action: submitted.action }
    }
    verified.set(search, { grant, receipt })
  }
  return {
    ...data,
    history,
    positions,
    verified,
    conflicts,
    recent: data.selected ?? prior?.recent,
  }
}

function history(data: Ledger, reference?: string, submitted?: Command, cursor?: string) {
  const selected = data.history.find((r) => r.search === data.selected)
  const { request, applied } = data
  if (
    !!reference !== !!selected ||
    !!reference !== !!applied ||
    !!reference !== !!request ||
    !!reference !== !!data.selected ||
    !!data.sample !== !!selected?.available ||
    new Set(data.history.map((r) => r.search)).size !== data.history.length
  )
    throw new ReadError("Check search history before continuing.")
  if (selected && request && applied) {
    // Match the exact operation even if another editor has since acted.
    // A start may join an existing search under a different reference.
    if (
      !selected.actions ||
      !selected.control ||
      reference !== request.reference ||
      applied.reference !== reference ||
      applied.lifetime !== request.lifetime ||
      !inOrder(applied, selected) ||
      (applied.reference === selected.control && applied.ceiling !== selected.ceiling) ||
      (request.action === "start"
        ? request.units !== applied.units ||
          request.cycles !== applied.cycles ||
          request.minutes !== applied.minutes ||
          request.units !== applied.ceiling
        : request.search !== applied.search ||
          (request.action === "limit" && request.ceiling !== applied.ceiling)) ||
      (submitted
        ? !selected.current ||
          data.lifetime !== submitted.lifetime ||
          !identical(request, submitted)
        : selected.search !== reference || request.action !== "start") ||
      (selected.current && request.lifetime !== data.lifetime)
    )
      mismatch()
  }
  const historical = !!selected?.closed
  return {
    data,
    historical,
    board: data.sample && !historical ? sampleBoard(data.sample, cursor) : undefined,
  }
}
export async function savedSearch(reference?: string, signal?: AbortSignal, submitted?: Command) {
  const result = await searchHistory({ ...policy(signal), query: reference ? { reference } : {} })
  return history(result.data, reference, submitted)
}
export async function findTraders(body: Command) {
  const { data } = await exploreSample({ ...policy(undefined, 40000), body })
  return history(data, body.reference, body)
}
export type BuyerOrder = Sample["window"]["order"]
export async function browseBuyers(
  reference: string,
  original: Board,
  cursor: string,
  signal: AbortSignal
) {
  const result = await searchHistory({ ...policy(signal), query: { reference, cursor } })
  const { board } = history(result.data, reference, undefined, cursor)
  if (!board?.discovery || !identical(original.discovery?.basis, board.discovery.basis))
    throw new ReadError("This sample is no longer available. Reopen the search to check it.")
  return board
}
function sampleBoard({ ranked, ...discovery }: Sample, cursor?: string): Board {
  const { basis, buyers: returned } = discovery
  const { page, order, total } = discovery.window
  const first = page === 1 && order === "seed"
  const offset = (page - 1) * 12
  checkRanking(ranked, defaultScope("all"))
  const [all] = basis.boards
  if (
    ranked.stale ||
    !validSample(basis) ||
    all.observed_at !== ranked.observed_at ||
    (cursor ? cursor !== discovery.revision + ":" + order + ":" + page : !first) ||
    first !== !!ranked.rows.length ||
    total > basis.additional ||
    (order !== "sparse" && order !== "light" && total !== basis.additional) ||
    (offset > 0 && offset >= total) ||
    returned.length !== Math.min(12, total - offset) ||
    (order === "sparse" && returned.some((b) => b.events !== 1)) ||
    (order === "light" && returned.some((b) => b.priority !== "light")) ||
    ranked.rows.length > Math.min(12, all.size) ||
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
