import { signIn, signOut, ownerSessions, endOwnerSession } from "@/generated/api/sdk.gen"
import { policy } from "@/platform/transport/client"
import { leave, open, lock, snapshot } from "@/platform/transport/session"
export { snapshot, subscribe } from "@/platform/transport/session"

export async function enter(installation: string, code: string) {
  const started = Date.now()
  const result = await signIn({ ...policy(), body: { installation, code } })
  open(result.data, started)
}

export async function exitWorkspace() {
  let confirmed = false
  try {
    confirmed = (await signOut({ ...policy() })).data.signed_out
  } catch {
    // Drop this tab's credentials even if the server response was lost.
  } finally {
    leave(!confirmed)
  }
}

export async function activeSessions(signal: AbortSignal) {
  const list = (await ownerSessions(policy(signal))).data.sessions
  if (
    list.filter((s) => s.current).length !== 1 ||
    new Set(list.map((s) => s.reference)).size !== list.length
  )
    throw new Error("Unverified session list")
  return list
}
export type SessionItem = Awaited<ReturnType<typeof activeSessions>>[number]
export async function endSession({ reference, current }: SessionItem) {
  const before = snapshot()
  let confirmed = false
  try {
    confirmed = (await endOwnerSession({ ...policy(), body: { reference, current } })).data
      .signed_out
    if (!confirmed) throw new Error("Unverified session exit")
  } finally {
    // Discard only the caller's in-memory credentials when the response was lost.
    if (current && before === snapshot() && before.active && before.target)
      lock(before.target, !confirmed)
  }
}

// Unmount private views first. A failed or delayed revocation must still clear local authority.
export async function lockThisTab() {
  const prior = snapshot()
  if (!prior.active || !prior.target) return
  const stop = () => {
    if (snapshot() === prior && prior.target) lock(prior.target, true)
  }
  const timer = window.setTimeout(stop, 4000)
  try {
    const current = (await activeSessions(AbortSignal.timeout(3500))).find((s) => s.current)
    if (current && snapshot() === prior) await endSession(current)
  } catch {
    // A changed installation or lost response is never confirmation.
  } finally {
    clearTimeout(timer)
    stop()
  }
}
