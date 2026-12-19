import {
  resolveWallet,
  watch,
  unwatch,
  watched,
  watchView,
  watchPositions,
} from "@/generated/api/sdk.gen"
import type {
  SavedBookmark,
  CreateBookmark,
  WalletPositionPageV1Schema,
} from "@/generated/api/types.gen"
import { policy, ReadError } from "@/platform/transport/client"
import { scaled } from "@/domain/strategy"
import { instant } from "@/domain/instant"

export type Wallet = SavedBookmark
type Positions = WalletPositionPageV1Schema
export type Edit =
  { kind: "save"; input: Wallet | CreateBookmark } | { kind: "remove"; input: Wallet }

function requireMatch(ok: unknown): asserts ok {
  if (!ok)
    throw new ReadError(
      "Wallet identity, scope or amounts could not be verified. Check current records."
    )
}

export async function resolve(address: string) {
  const data = (await resolveWallet({ ...policy(), query: { address } })).data
  requireMatch(data.requested_address === address && instant(data.observed_at) !== undefined)
  return data
}

function unique(rows: Wallet[]) {
  requireMatch(
    new Set(rows.map((r) => r.id)).size === rows.length &&
      new Set(rows.map((r) => r.address)).size === rows.length
  )
}
export async function directory(signal?: AbortSignal) {
  const { data } = await watched({ ...policy(signal), query: {} })
  requireMatch(!("wallet_count" in data))
  unique(data.wallets)
  return data.wallets
}
export async function overview(page: number, signal: AbortSignal) {
  const { data } = await watched({
    ...policy(signal),
    query: { overview: "1", page: String(page) },
  })
  requireMatch("wallet_count" in data)
  unique(data.wallets)
  const fresh = data.wallets.filter((r) => r.status === "fresh")
  const total = fresh.reduce((sum, r) => sum + ("usdc" in r ? scaled(r.usdc) : 0n), 0n)
  const at = instant(data.read_at)
  requireMatch(at !== undefined && Number.isSafeInteger(data.fresh_seconds))
  let oldest: bigint | null = null,
    newest: bigint | null = null
  for (const row of fresh) {
    const stamp = "observed_at" in row ? instant(row.observed_at) : undefined
    requireMatch(
      stamp !== undefined && stamp <= at && at - stamp < BigInt(data.fresh_seconds) * 1000000000n
    )
    if (oldest === null || stamp < oldest) oldest = stamp
    if (newest === null || stamp > newest) newest = stamp
  }
  requireMatch(
    data.pages === Math.max(1, Math.ceil(data.wallets.length / data.limit)) &&
      data.page === Math.min(page, data.pages) &&
      data.wallet_count === data.wallets.length &&
      data.fresh_count === fresh.length &&
      data.complete === (fresh.length > 0 && fresh.length === data.wallet_count) &&
      (fresh.length
        ? data.subtotal_usdc !== null &&
          scaled(data.subtotal_usdc) === total &&
          instant(data.oldest_observed_at) === oldest &&
          instant(data.newest_observed_at) === newest
        : data.subtotal_usdc === null &&
          data.oldest_observed_at === null &&
          data.newest_observed_at === null)
  )
  return data
}
function verify(page: Positions, wallet: Wallet, cursor: string | null, trail: string[] = []) {
  requireMatch(
    page.wallet_id === wallet.id &&
      page.address === wallet.address &&
      page.cursor === cursor &&
      page.more === (page.next_cursor !== null) &&
      (page.next_cursor === null ||
        (!page.limit_reached && page.items.length > 0 && !trail.includes(page.next_cursor))) &&
      new Set(page.items.map((row) => row.asset_id)).size === page.items.length &&
      page.items.every((p) => !p.market_identity || p.market_identity.asset_id === p.asset_id)
  )
  return page
}
export async function view(wallet: Wallet, signal: AbortSignal) {
  const { data } = await watchView({ ...policy(signal), query: { id: wallet.id } })
  requireMatch(
    data.id === wallet.id &&
      data.address === wallet.address &&
      data.revision === wallet.revision &&
      data.label === wallet.label
  )
  if (!("unavailable" in data.positions)) verify(data.positions, wallet, null)
  return data
}
export async function positions(wallet: Wallet, trail: string[], signal: AbortSignal) {
  const cursor = trail.at(-1)!
  return verify(
    (await watchPositions({ ...policy(signal), query: { id: wallet.id, cursor } })).data,
    wallet,
    cursor,
    trail
  )
}

export async function commit(change: Edit) {
  if (change.kind === "remove") {
    const { id, address, revision } = change.input
    return (await unwatch({ ...policy(), body: { id, address, revision } })).data.removed
      ? "Removal confirmed."
      : "Already absent."
  }
  const input = change.input
  const { data } = await watch({ ...policy(), body: input })
  requireMatch(
    data.id === input.id &&
      input.address === data.address &&
      data.label === input.label &&
      data.revision === ("revision" in input ? input.revision + 1 : 1)
  )
  return "Watch saved."
}
