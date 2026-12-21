import {
  exploreWallet as callExploreWallet,
  selection as callSelection,
} from "@/generated/api/sdk.gen"
import { policy, ReadError } from "@/platform/transport/client"
import { matchingDefinitions } from "@/domain/ranking"
import { checkRanking } from "./board"
import { identical } from "@/platform/transport/values"
import { observation } from "@/domain/observation"
import type { Board } from "../model/markets"
import type { Scope } from "../model/scope"
export type Observation = import("@/generated/api/types.gen").ExploreWalletResponse
export function matchesObservation(
  saved: import("@/generated/api/types.gen").WorkspaceResponse["selections"][number]["evidence"],
  data: Observation
) {
  return !!data.projection && identical(observation(saved), observation(data.projection))
}
export async function inspect({
  scope,
  address,
  discovery,
}: {
  scope: Scope
  address: string
  discovery?: Board["discovery"]
}) {
  const { family, period, category } = scope
  const buyer = discovery?.buyers.find((row) => row.address === address)
  const data = (
    await callExploreWallet({
      ...policy(),
      query: {
        family,
        address,
        period,
        ...(category ? { category } : {}),
        ...(buyer ? { discovery: discovery?.revision } : {}),
      },
    })
  ).data
  checkRanking(data, { ...scope, sort: "pnl" })
  const e = data.projection,
    row = data.rows[0]
  if (
    data.observation_id !== (e?.observation_id ?? null) ||
    (e &&
      (e.address !== address ||
        (buyer && discovery
          ? !identical(e.discovery, { revision: discovery.revision, basis: discovery.basis, buyer })
          : !!e.discovery) ||
        e.family !== family ||
        e.period !== period ||
        e.category !== category ||
        e.standing_scope.family !== family ||
        e.standing_scope.category !== category ||
        e.sort !== data.sort ||
        e.source_id !== data.source_id ||
        e.source_version !== data.source_version ||
        e.stale !== data.stale ||
        e.standing_available !== !!row ||
        e.standing_stale !== data.stale ||
        e.standing_observed_at !== data.observed_at ||
        e.observed_at !== data.observed_at ||
        e.provider_at !== data.provider_at ||
        !matchingDefinitions(data.definitions, e.definitions) ||
        e.rank !== (row?.rank ?? null) ||
        e.name !== (row?.name ?? address) ||
        e.pnl !== (row?.pnl ?? null) ||
        e.volume !== (row?.volume ?? null))) ||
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
  const receipt = (
    await callSelection({
      ...policy(),
      body: { family, address, period, category, observation_id },
    })
  ).data
  if (
    receipt.family !== family ||
    receipt.address !== address ||
    !Number.isSafeInteger(receipt.revision) ||
    receipt.revision < 1
  )
    throw new ReadError("Selection receipt mismatch.")
  return receipt
}
