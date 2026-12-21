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
export type Ledger = SearchHistoryResponse
type Grant = Ledger["history"][number]
type Effect = Grant["last_change"]
function sameGrant(a: Grant | Effect, b: Grant | Effect) {
  return (
    a.search === b.search &&
    a.units === b.units &&
    a.minutes === b.minutes &&
    a.cycles === b.cycles &&
    a.expires_ms === b.expires_ms
  )
}
function controllingChange(change: Effect) {
  if (change.generation === 1)
    return (
      change.search === change.reference &&
      change.phase === "ready" &&
      change.ceiling === change.units &&
      change.used === 0 &&
      change.completed === 0
    )
  if (change.reference === change.search || change.phase === "running") return false
  if (change.phase === "stopped") return true
  return (
    change.completed < change.cycles && (change.phase === "paused" || change.used < change.ceiling)
  )
}

function followsControl(prior: Effect, next: Effect) {
  // Adjacent *recorded commands* only. A paused lease cannot consume, publish
  // or skip a generation. A fresh worker claim takes its own generation.
  const steps = next.generation - prior.generation
  if (
    prior.phase === "stopped" ||
    steps <= 0 ||
    next.used < prior.used ||
    next.completed < prior.completed ||
    (next.phase !== "paused" && next.ceiling !== prior.ceiling)
  )
    return false
  if (prior.phase === "paused")
    return steps === 1 && prior.used === next.used && prior.completed === next.completed
  // An automatic pause also takes a generation before a user can resume.
  const workers = steps - 1 - Number(next.phase === "ready")
  return (
    workers >= next.completed - prior.completed &&
    next.used <= prior.ceiling &&
    (workers > 0 || next.used === prior.used)
  )
}

function controlPath(controls: Effect[], grant: Grant) {
  const end = grant.last_change
  if (
    controls[0]?.generation !== 1 ||
    !identical(controls.at(-1), end) ||
    new Set(controls.map((c) => c.reference)).size !== controls.length
  )
    return false
  return controls.every(
    (change, i) =>
      sameGrant(change, end) &&
      change.lifetime === end.lifetime &&
      change.ceiling <= change.units &&
      change.used <= change.units &&
      controllingChange(change) &&
      (!i || followsControl(controls[i - 1]!, change))
  )
}
function currentGrant(g: Grant, lifetime: string, now: number) {
  const change = g.last_change
  const active = g.current && g.expires_ms > now
  if (
    !sameGrant(g, change) ||
    !controllingChange(change) ||
    (g.current && change.lifetime !== lifetime) ||
    change.ceiling !== g.ceiling ||
    change.used > g.used ||
    change.completed > g.completed ||
    change.generation > g.generation ||
    g.resumable !==
      (active && g.phase === "paused" && g.used < g.ceiling && g.completed < g.cycles) ||
    (!active && g.phase !== "paused" && g.phase !== "stopped" && g.phase !== "complete") ||
    (g.phase === "ready" && (g.used >= g.ceiling || g.completed >= g.cycles))
  )
    return false
  if (change.generation !== g.generation) {
    // Restore and expiry retire work without granting another lease.
    if (change.phase !== "ready")
      return g.phase === "stopped" && change.used === g.used && change.completed === g.completed
    // A worker can debit repeatedly, then publish one cycle in its claim.
    // A stored pause or retirement consumes a separate generation. An
    // expiry/restore overlay can also cover a still running claim.
    const paused = g.phase === "paused" && !(!active && ["expired", "restored"].includes(g.reason))
    const ended = paused || g.phase === "stopped"
    const claims = g.generation - change.generation - Number(ended)
    const published = g.completed - change.completed
    if (g.used > g.ceiling || claims < published || (claims === 0 && g.used !== change.used))
      return false
    if (g.phase === "running") return claims > published && g.completed < g.cycles
    if (g.phase === "ready" || g.phase === "complete")
      return (
        published > 0 && (g.phase === "ready" || g.completed === g.cycles || g.used === g.ceiling)
      )
    if (paused && (g.reason === "adjusted" || g.completed >= g.cycles)) return false
    // Source failures occur after admission, unlike pre-claim limit and
    // capacity refusals, which may pause without any new worker.
    return !paused || claims > published || ["limit", "storage"].includes(g.reason)
  }
  return (
    change.used === g.used &&
    change.completed === g.completed &&
    (change.phase === g.phase || (!active && change.phase === "ready" && g.phase === "paused"))
  )
}
function appliedEffect(data: Ledger, grant: Grant, command: Command, before?: Ledger) {
  const effect = data.applied
  const controls = data.controls
  if (
    !effect ||
    !controlPath(controls, grant) ||
    effect.reference !== command.reference ||
    effect.lifetime !== command.lifetime ||
    !sameGrant(grant, effect) ||
    effect.generation > grant.generation ||
    effect.completed > grant.completed ||
    effect.used > grant.used ||
    effect.ceiling > effect.units ||
    grant.last_change.lifetime !== effect.lifetime
  )
    return false
  const prior = before?.history.find((g) => g.search === grant.search)
  if (
    prior &&
    (!sameGrant(prior, grant) ||
      grant.used < prior.used ||
      grant.completed < prior.completed ||
      grant.generation < prior.generation ||
      (grant.generation === prior.generation && prior.ceiling !== grant.ceiling))
  )
    return false
  if (command.action === "start")
    return (
      (effect.phase === "ready" || effect.phase === "running") &&
      effect.ceiling === command.units &&
      (effect.search === effect.reference
        ? identical(effect, controls[0])
        : !controls.some((c) => c.reference === effect.reference) &&
          (!prior ||
            (effect.generation >= prior.generation &&
              effect.used >= prior.used &&
              effect.completed >= prior.completed)) &&
          (effect.generation !== 1 ||
            (effect.phase === "ready" && !effect.used && !effect.completed)))
    )
  const index = controls.findIndex((c) => c.reference === command.reference)
  if (
    !prior?.current ||
    index < 1 ||
    !identical(prior.last_change, controls[index - 1]) ||
    !identical(effect, controls[index]) ||
    prior.generation !== command.generation ||
    before?.lifetime !== command.lifetime ||
    effect.generation !== command.generation + 1 ||
    effect.used < prior.used ||
    effect.used > Math.max(prior.used, prior.ceiling) ||
    (command.action === "resume" && !prior.resumable) ||
    effect.completed < prior.completed ||
    (prior.phase !== "running" &&
      (effect.used !== prior.used || effect.completed !== prior.completed))
  )
    return false
  if (command.action === "limit")
    return effect.phase === "paused" && effect.ceiling === command.ceiling
  return (
    effect.ceiling === prior.ceiling &&
    (command.action === "stop" ? effect.phase === "stopped" : effect.phase === "ready")
  )
}
function validGrant(r: Grant, data: Ledger) {
  return (
    r.used >= 0 &&
    r.used <= r.units &&
    r.completed >= 0 &&
    r.completed <= r.cycles &&
    r.units >= 3 &&
    r.units <= 12 &&
    r.ceiling >= 0 &&
    r.ceiling <= r.units &&
    r.minutes >= 1 &&
    r.minutes <= 30 &&
    [1, 2].includes(r.cycles) &&
    r.expires_ms - data.now_ms <= r.minutes * 60000 &&
    (r.phase === "stopped" || r.available === r.completed > 0) &&
    currentGrant(r, data.lifetime, data.now_ms)
  )
}

// A reference identifies one immutable effect, and a control generation has
// one owner. Retain the observed controls only while their search is present.
// A directory may omit intermediate controls. A selected read must include them.
type Confirmation = { effect: Effect; action: Command["action"] }
type Evidence = { grant: Grant; controls: Effect[]; receipt?: Confirmation }
export type SearchState = Ledger & {
  verified: Map<string, Evidence>
  positions: Map<string, number>
  conflicts: { search: string; receipt?: Confirmation }[]
  recent?: string
}

function consistent(prior: Evidence, g: Grant, path?: Effect[]) {
  const old = prior.grant
  const change = g.last_change
  if (
    !sameGrant(old, g) ||
    old.last_change.lifetime !== change.lifetime ||
    g.generation < old.generation ||
    g.used < old.used ||
    g.completed < old.completed ||
    change.generation < old.last_change.generation
  )
    return false
  if (path) {
    const byGeneration = new Map(path.map((c) => [c.generation, c]))
    if (!prior.controls.every((c) => identical(c, byGeneration.get(c.generation)))) return false
  }
  if (change.generation === old.last_change.generation) {
    if (!identical(change, old.last_change)) return false
    return (
      g.generation !== old.generation ||
      old.phase === "running" ||
      (g.used === old.used && g.completed === old.completed)
    )
  }
  // An edit cannot rewrite a generation already observed or reuse a receipt.
  const adjacent = change.generation === old.generation + 1
  return (
    change.generation > old.generation &&
    old.phase !== "stopped" &&
    change.used >= old.used &&
    change.completed >= old.completed &&
    !prior.controls.some((c) => c.reference === change.reference) &&
    (!adjacent || change.phase === "paused" || change.ceiling === old.ceiling) &&
    (!adjacent || change.phase !== "ready" || old.resumable) &&
    (!adjacent ||
      old.phase === "running" ||
      (change.used === old.used && change.completed === old.completed))
  )
}

export function reconcileSearches(
  data: Ledger,
  before?: SearchState,
  submitted?: Command
): SearchState {
  const prior = before?.lifetime === data.lifetime ? before : undefined
  const verified = new Map<string, Evidence>()
  const conflicts: SearchState["conflicts"] = []
  const history: Grant[] = []
  const positions = new Map(data.history.map((g, i) => [g.search, data.history.length - i]))
  const references = new Map<string, string>()
  for (const [search, proof] of prior?.verified ?? []) {
    for (const c of proof.controls) references.set(c.reference, search)
  }
  for (const g of data.history) {
    const old = prior?.verified.get(g.search)
    const path = data.selected === g.search ? data.controls : undefined
    const change = g.last_change
    const claimed = path ?? [change]
    const crossed = claimed.some(
      (c) => references.has(c.reference) && references.get(c.reference) !== g.search
    )
    if (!validGrant(g, data) || crossed || (old && !consistent(old, g, path))) {
      if (path) throw new ReadError("Search receipt mismatch. Check the original request.")
      if (old) verified.set(g.search, old)
      conflicts.push({ search: g.search, receipt: old?.receipt })
      continue
    }
    history.push(g)
    if (!g.current) continue
    const controls =
      path ??
      (old && old.grant.last_change.generation === change.generation
        ? old.controls
        : [...(old?.controls ?? []), change])
    const receipt =
      path && submitted && data.applied
        ? { effect: data.applied, action: submitted.action }
        : old?.receipt
    verified.set(g.search, { grant: g, controls, receipt })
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

function history(
  data: SearchHistoryResponse,
  reference?: string,
  submitted?: Command,
  before?: Ledger,
  cursor?: string
) {
  const selected = data.history.find((r) => r.search === data.selected)
  const command = data.request
  if (
    !!reference !== !!selected ||
    !!reference !== !!data.controls.length ||
    !!reference !== !!data.applied ||
    !!reference !== !!command ||
    !!reference !== !!data.selected ||
    !!data.sample !== !!selected?.available ||
    new Set(data.history.map((r) => r.search)).size !== data.history.length
  )
    throw new ReadError("Check search history before continuing.")
  if (selected && !validGrant(selected, data))
    throw new ReadError("Search receipt mismatch. Check the original request.")
  if (selected && command) {
    // Two starts may share one grant. The operation has its own immutable
    // reference, while a later stop/resume must name that exact shared job.
    if (
      command.reference !== reference ||
      !appliedEffect(data, selected, command, before) ||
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
    board: data.sample && !historical ? sampleBoard(data.sample, cursor) : undefined,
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
export type BuyerOrder = Sample["window"]["order"]
export async function browseBuyers(
  reference: string,
  original: Board,
  cursor: string,
  signal: AbortSignal
) {
  const result = await searchHistory({ ...policy(signal), query: { reference, cursor } })
  const { board } = history(result.data, reference, undefined, undefined, cursor)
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
