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
  buyerPageSize,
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
function metered(view: Observation) {
  const { trial, runs } = view
  return trial
    ? !!view.enrich &&
        !!view.settlements &&
        view.cycles > 2 &&
        Number.isSafeInteger(runs) &&
        runs! >= 0 &&
        runs! <= trial.max_runs
    : !runs
}
function inOrder(earlier: Observation, later: Observation) {
  return (
    metered(earlier) &&
    metered(later) &&
    identical(earlier.trial ?? null, later.trial ?? null) &&
    (earlier.runs ?? 0) <= (later.runs ?? 0) &&
    earlier.search === later.search &&
    earlier.units === later.units &&
    earlier.cycles === later.cycles &&
    !!earlier.enrich === !!later.enrich &&
    !!earlier.settlements === !!later.settlements &&
    earlier.minutes === later.minutes &&
    earlier.expires_ms === later.expires_ms &&
    earlier.generation <= later.generation &&
    earlier.used <= later.used &&
    earlier.completed <= later.completed
  )
}

function sameUsage(a: Observation, b: Observation) {
  return a.used === b.used && a.completed === b.completed && (a.runs ?? 0) === (b.runs ?? 0)
}

// Bind the effect to both observations. Charges already in flight belong to
// the previous cap. Reducing the cap below past usage never refunds it.
function matchesSubmission(
  old: Grant | undefined,
  command: Command,
  effect: Confirmation["effect"]
) {
  if (old && !inOrder(old, effect)) return false
  if (command.action === "start") return true
  if (
    !old ||
    command.generation !== old.generation ||
    effect.generation !== command.generation + 1 ||
    effect.reference === old.control ||
    (command.action !== "limit" && effect.ceiling !== old.ceiling)
  )
    return false
  if (sameUsage(old, effect)) return true
  return (
    old.phase === "running" && effect.used <= old.ceiling && effect.completed <= old.completed + 1
  )
}

// A settled effect and its unchanged control describe one set of counters.
// A later control can change the current view without rewriting that effect.
function matchesSnapshot(old: Observation, next: Grant) {
  if (!inOrder(old, next)) return false
  const projected = "control" in old
  const control = projected ? old.control : old.reference
  if (control !== next.control) return next.generation > old.generation
  if (old.ceiling !== next.ceiling) return false
  const settled = projected ? old.settled : old.phase === "paused" || old.phase === "stopped"
  if (!settled) return true
  return (
    next.settled &&
    sameUsage(old, next) &&
    ((next.generation === old.generation && next.phase === old.phase) ||
      (next.closed && next.phase === "stopped" && next.generation > old.generation))
  )
}

// A tab has one unresolved write. A directory can witness its exact control
// without acknowledging the write or remaining the newest directory. Keep
// that evidence with the command until its direct reply or explicit readback.
export function trackCommand(command: Command, before: SearchState) {
  let checkpoint: Grant | undefined
  let conflict = false
  let reading: Promise<void> | undefined
  return {
    command,
    observe(directory: Promise<{ data: Ledger }>, signal: AbortSignal) {
      reading = directory.then(
        ({ data }) => {
          if (signal.aborted || data.lifetime !== command.lifetime) return
          const search = command.action === "start" ? command.reference : command.search
          const grant = data.history.find((row) => row.search === search)
          if (grant?.current && grant.actions && grant.control === command.reference) {
            if (checkpoint && !matchesSnapshot(checkpoint, grant)) conflict = true
            checkpoint ??= grant
          }
        },
        () => undefined
      ) // The directory query reports its own error.
    },
    async confirm(data: Ledger) {
      // Include a re-entry read already in flight, in either delivery order.
      if (reading) await reading
      if (conflict || (checkpoint && (!data.applied || !matchesSnapshot(data.applied, checkpoint))))
        mismatch()
      return searchView(data, before, command)
    },
  }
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
    if (
      !control ||
      !actions ||
      !metered(grant) ||
      (old && grant.current && !matchesSnapshot(old.grant, grant))
    ) {
      if (search === data.selected) mismatch()
      if (old && grant.current) verified.set(search, old)
      conflicts.push({ search, receipt: grant.current ? old?.receipt : undefined })
      continue
    }
    history.push(grant)
    if (!grant.current) continue
    let receipt = old?.receipt
    if (search === data.selected && submitted && data.applied) {
      if (!matchesSubmission(old?.grant, submitted, data.applied)) mismatch()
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

function normalized(command: Command) {
  return command.action === "start" ? { enrich: false, settlements: false, ...command } : command
}

function history(
  data: Ledger,
  reference?: string,
  submitted?: Command,
  cursor?: string,
  cycle?: number
) {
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
      // A joined start observes someone else's control and may share its generation.
      (request.action === "start" && applied.reference !== applied.search
        ? !inOrder(applied, selected)
        : !matchesSnapshot(applied, selected)) ||
      (request.action === "start"
        ? (applied.phase !== "ready" && applied.phase !== "running") ||
          (applied.reference === applied.search &&
            (applied.generation !== 1 ||
              applied.used !== 0 ||
              applied.completed !== 0 ||
              !!applied.runs)) ||
          !identical(request.trial ?? null, applied.trial ?? null) ||
          request.units !== applied.units ||
          request.cycles !== applied.cycles ||
          !!request.enrich !== !!applied.enrich ||
          !!request.settlements !== !!applied.settlements ||
          request.minutes !== applied.minutes ||
          request.units !== applied.ceiling
        : request.search !== applied.search ||
          applied.phase !==
            ({ limit: "paused", resume: "ready", stop: "stopped" } as const)[request.action] ||
          (request.action === "limit" && request.ceiling !== applied.ceiling)) ||
      (submitted
        ? !selected.current ||
          data.lifetime !== submitted.lifetime ||
          !identical(normalized(request), normalized(submitted))
        : selected.search !== reference || request.action !== "start") ||
      (selected.current && request.lifetime !== data.lifetime)
    )
      mismatch()
  }
  const record = data.record
  if (
    (cycle !== undefined && cycle !== record?.cycle) ||
    !!record !== (!!data.sample && !!selected && selected.cycles > 2) ||
    (record &&
      (!selected ||
        record.cycle < 1 ||
        record.cycle > selected.completed ||
        record.cycle !== (cycle ?? selected.completed) ||
        !!record.recording !== !!selected.trial ||
        record.used > selected.used ||
        record.observed_at !== data.sample?.basis.observed_at))
  )
    mismatch()
  const historical = !!selected?.closed && !record
  return {
    data,
    historical,
    board:
      data.sample && selected && !historical
        ? sampleBoard(data.sample, data.now_ms, selected.search, record?.cycle, cursor)
        : undefined,
  }
}
export async function savedSearch(
  reference?: string,
  signal?: AbortSignal,
  submitted?: Command,
  cycle?: number
) {
  const result = await searchHistory({
    ...policy(signal),
    query: reference ? { reference, cycle } : {},
  })
  return history(result.data, reference, submitted, undefined, cycle)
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
  signal: AbortSignal,
  cycle?: number
) {
  const result = await searchHistory({ ...policy(signal), query: { reference, cursor, cycle } })
  const { board } = history(result.data, reference, undefined, cursor, cycle)
  if (!board?.discovery || !identical(original.discovery?.basis, board.discovery.basis))
    throw new ReadError("This sample is no longer available. Reopen the search to check it.")
  return board
}
function sampleBoard(
  { ranked, ...discovery }: Sample,
  issuedMs: number,
  reference: string,
  cycle?: number,
  cursor?: string
): Board {
  const { basis, buyers: returned } = discovery
  const { page, order, total } = discovery.window
  const first = page === 1 && order === "seed"
  const offset = (page - 1) * buyerPageSize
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
    returned.length !== Math.min(buyerPageSize, total - offset) ||
    (order === "sparse" &&
      returned.some((b) => b.events !== 1 || b.unattributed_buy_at !== undefined)) ||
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
    discovery: {
      ...discovery,
      issuedMs,
      buyers,
      withheld: returned.length - buyers.length,
      publication: { reference, revision: discovery.revision, ...(cycle && { cycle }) },
    },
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
