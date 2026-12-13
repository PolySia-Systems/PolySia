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
