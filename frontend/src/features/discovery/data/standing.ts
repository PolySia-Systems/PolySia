import { matchingDefinitions, standingSource } from "@/domain/ranking"
import { sameTime } from "@/domain/instant"
import * as wallet from "@/generated/exploreWallet.cjs"
import * as save from "@/generated/selection.cjs"
import { read, ReadError } from "@/platform/transport/read"
import { checkRanking } from "./board"
import type { Scope } from "../model/scope"
export type Observation = wallet.Result
export async function inspect({ scope, address }: { scope: Scope; address: string }) {
  const { family, period, category } = scope
  const data = await read(wallet, {
    query: { family, address, period, ...(category ? { category } : {}) },
  })
  checkRanking(data, { ...scope, sort: "pnl" })
  if (
    data.address !== address ||
    data.source !== standingSource(family) ||
    data.rows.length > 1 ||
    data.rows.some((r) => r.address !== address) ||
    (data.stale && data.observation_id)
  )
    throw new ReadError("This standing does not match the requested wallet.")
  return data
}
export async function saveObservation(data: Observation) {
  const { family, address, period, category, observation_id } = data
  if (!observation_id || data.stale)
    throw new ReadError("Review fresh evidence to save this wallet.", 0)
  const receipt = await read(save, { body: { family, address, period, category, observation_id } })
  if (
    receipt.family !== family ||
    receipt.address !== address ||
    !Number.isSafeInteger(receipt.revision) ||
    receipt.revision < 1
  )
    throw new ReadError("Selection receipt mismatch.")
  return receipt
}
type Record = import("@/generated/workspace.cjs").Result["selections"][number]
export function associated(data: Observation, records: Record[]) {
  const id = data.observation_id
  if (!id) return false
  const record = records.find(
    (r) =>
      r.evidence.observation_id === id ||
      r.budget_review?.observation_id === id ||
      r.first_budget_review?.observation_id === id
  )
  if (!record) return false
  const e = record.evidence,
    row = data.rows[0]
  if (
    record.address !== data.address ||
    record.family !== data.family ||
    e.observation_id !== id ||
    e.sort !== data.sort ||
    !e.standing_scope ||
    e.standing_available !== !!row ||
    e.standing_stale !== data.stale ||
    !sameTime(e.standing_observed_at, data.observed_at) ||
    !e.definitions ||
    !matchingDefinitions(e.definitions, data.definitions) ||
    e.period !== data.period ||
    e.category !== data.category ||
    e.source !== data.source ||
    e.stale ||
    e.rank !== (row?.rank ?? null) ||
    e.pnl !== (row?.pnl ?? null) ||
    e.volume !== (row?.volume ?? null) ||
    e.name !== (row?.name ?? data.address) ||
    !sameTime(e.observed_at, data.observed_at) ||
    (e.provider_at !== data.provider_at && !sameTime(e.provider_at, data.provider_at))
  )
    throw new ReadError("The original evidence does not match this standing.")
  return true
}
