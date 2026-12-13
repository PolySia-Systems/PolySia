import {
  isBoard,
  isWorkspace,
  type ResearchBoard,
  type ResearchWorkspace,
} from "./generated/contracts.cjs"
export type Board = ResearchBoard
export type Trader = Board["rows"][number]
export type Market = Board["family"]
export type Period = Board["period"]
export type Metric = Board["sort"]
export type Appearance = ResearchWorkspace["preferences"]["appearance"]
export type Scope = Pick<Board, "family" | "period" | "sort"> & { category: string | null }
export type Page = Scope & { cursor?: string }

export const markets = { predictions: "Predictions", combos: "Combos", perps: "Perps" }
export const periods = { day: "Day", week: "Week", month: "Month", all: "All time" }
export const topics = { overall: "All categories", sports: "Sports", esports: "Esports" }
export const metrics = { pnl: "PnL", volume: "Volume" }
export const defaultScope = (period: Period): Scope => ({
  family: "predictions",
  category: "overall",
  period,
  sort: "pnl",
})

export function readScope(period: Period): Page {
  const params = new URLSearchParams(location.search)
  const family = params.get("family") as Market
  const interval = params.get("period") as Period
  const topic = params.get("category") ?? "overall"
  const cursor = params.get("cursor")
  const market = Object.hasOwn(markets, family) ? family : "predictions"
  return {
    family: market,
    period: Object.hasOwn(periods, interval) ? interval : period,
    category:
      market === "perps"
        ? null
        : market === "combos"
          ? "combos"
          : Object.hasOwn(topics, topic)
            ? topic
            : "overall",
    sort: params.get("sort") === "volume" && market !== "combos" ? "volume" : "pnl",
    ...(cursor ? { cursor } : {}),
  }
}

export function search(page: Page) {
  const query = new URLSearchParams({ family: page.family, period: page.period, sort: page.sort })
  if (page.category) query.set("category", page.category)
  if (page.cursor) query.set("cursor", page.cursor)
  return query.toString()
}

export class ReadError extends Error {
  constructor(message: string, readonlyCode?: number) {
    super(message)
    this.status = readonlyCode
  }
  status?: number
}

async function read<T>(path: string, guard: (x: unknown) => x is T, cancel: AbortSignal) {
  const timeout = AbortSignal.timeout(18000)
  try {
    const response = await fetch(path, {
      signal: AbortSignal.any([cancel, timeout]),
      cache: "no-store",
      redirect: "error",
      mode: "same-origin",
    })
    if (response.status !== 200) {
      const status = response.status
      throw new ReadError(
        status === 409
          ? "This page expired. Return to the first page to continue."
          : status === 403
            ? "Access denied. Check the private workspace connection."
            : status === 400
              ? "The source rejected this request. Check the filters or return to the first page."
              : "The source is unavailable. Try again shortly.",
        status
      )
    }
    if (!response.headers.get("content-type")?.startsWith("application/json"))
      throw new ReadError("The response format could not be verified.")
    const data: unknown = await response.json()
    if (!guard(data)) throw new ReadError("The response could not be verified.")
    return data
  } catch (error) {
    if (error instanceof ReadError || cancel.aborted) throw error
    throw new ReadError(
      timeout.aborted
        ? "Request timed out. Try again."
        : "Could not read the workspace response. Check the connection and retry."
    )
  }
}

export async function preferences(signal: AbortSignal) {
  const { period, preferences } = await read("/api/workspace", isWorkspace, signal)
  try {
    new Intl.DateTimeFormat("en", { timeZone: preferences.time_zone })
  } catch {
    throw new ReadError("The saved time zone is unavailable in this browser.")
  }
  return { period, appearance: preferences.appearance, zone: preferences.time_zone }
}

export async function fetchBoard(page: Page, signal: AbortSignal) {
  const board = await read("/api/explore-board?" + search(page), isBoard, signal)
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
    !["pnl", "volume"].every((key) => {
      const def = board.definitions[key as Metric]
      return (
        def.id === id + "." + key + "." + period + ".v1" && def.unit.trim() && def.meaning.trim()
      )
    }) ||
    board.definitions.pnl.unit !== (family === "perps" ? "USD" : "USDC") ||
    board.definitions.volume.unit !==
      (family === "perps" ? "USD notional" : family === "combos" ? "unavailable" : "shares") ||
    board.rows.some(
      (r) =>
        (r.rank !== null && (!Number.isSafeInteger(r.rank) || r.rank < 1)) ||
        (r.volume !== null && (family === "combos" || r.volume.startsWith("-")))
    ) ||
    new Set(board.rows.map((r) => r.address)).size !== board.rows.length ||
    (board.total !== null &&
      (!Number.isSafeInteger(board.total) || board.total < board.rows.length)) ||
    (next !== null && (next === cursor || !board.rows.length || !/^[ -~]{1,4096}$/.test(next)))
  )
    throw new ReadError("These results do not match the requested ranking. Refresh to check again.")
  return board
}

export function shortAddress(address: string) {
  return address.slice(0, 6) + "…" + address.slice(-4)
}

export function nameOf(row: Trader) {
  return !row.name.trim() || row.name === row.address ? shortAddress(row.address) : row.name
}

// Preserve the signed decimal and all trailing zeros. Only chart geometry uses Number.
export function amount(value: string | null, signed = false, locale = "en-US") {
  if (value === null) return "—"
  const negative = value.startsWith("-")
  const [whole, fraction] = value.replace(/^-/, "").split(".")
  const formatter = new Intl.NumberFormat(locale)
  const mark = negative ? "−" : signed && /[1-9]/.test(value) ? "+" : ""
  const point = formatter.formatToParts(1.1).find((p) => p.type === "decimal")?.value
  const digit = new Intl.NumberFormat(locale, { useGrouping: false })
  return (
    mark +
    formatter.format(BigInt(whole)) +
    (fraction ? point + fraction.replace(/\d/g, (d) => digit.format(+d)) : "")
  )
}

export function observationTime(iso: string, zone: string, exact = false) {
  const parts = new Intl.DateTimeFormat("en-GB", {
    timeZone: zone,
    day: "numeric",
    month: "short",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
    ...(exact ? { second: "2-digit" } : {}),
  }).formatToParts(new Date(iso))
  const fraction = iso.match(/T\d\d:\d\d:\d\d(\.\d+)/)?.[1] ?? ""
  return (
    parts.map((part) => (part.type === "second" ? part.value + fraction : part.value)).join("") +
    " " +
    zone
  )
}
