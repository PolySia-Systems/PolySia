import {
  sendControl,
  changeSendControl,
  recentDiagnostics,
  hostObservation,
  restriction,
  releaseStatus,
  requestRelease,
} from "@/generated/api/sdk.gen"
import { policy, ReadError } from "@/platform/transport/client"
import type { Notice, Diagnostic } from "@/generated/api/types.gen"

export async function locationCheck(signal: AbortSignal, refresh: boolean) {
  const t = performance.now()
  const { data } = await restriction({ ...policy(signal), query: refresh ? { refresh: "1" } : {} })
  const age = Date.parse(data.checked_at) - Date.parse(data.observed_at)
  if (!Number.isFinite(age) || age < 0 || !data.workspace)
    throw new ReadError("Unverified restriction evidence.")
  return { ...data, age, started: t }
}
export const release = async (signal?: AbortSignal) => (await releaseStatus(policy(signal))).data
export async function request(offer: Notice) {
  const current = await release()
  if (
    current.phase !== "staged" ||
    current.holds.length ||
    current.id !== offer.id ||
    current.version !== offer.version ||
    (current.version && current.channel?.status !== "available") ||
    current.target !== offer.target
  )
    throw new ReadError("The staged release changed. Nothing sent. Review the current offer.", 0)
  const { data } = await requestRelease({ ...policy(), body: { id: offer.id } })
  if (
    data.target !== offer.target ||
    data.id !== offer.id ||
    (data.version ?? null) !== (offer.version ?? null)
  )
    throw new ReadError("The request receipt did not match. Check release status.")
  return data
}
export function diagnostic(error: unknown): Diagnostic | undefined {
  return error instanceof ReadError ? error.diagnostic : undefined
}

export const readControl = async (signal: AbortSignal) => (await sendControl(policy(signal))).data
export const hostDetails = async (signal: AbortSignal) =>
  (await hostObservation(policy(signal))).data
export const incidents = async (signal: AbortSignal) =>
  (await recentDiagnostics(policy(signal))).data
export type SendCommand = import("@/generated/api/types.gen").ChangeSendControl
export async function changeControl(body: SendCommand) {
  const { data } = await changeSendControl({ ...policy(), body })
  if (
    data.command !== body.command ||
    data.state !== body.state ||
    data.revision !== body.revision + 1
  )
    throw new ReadError("Send restriction unverified. Check the original command.")
  return data
}
