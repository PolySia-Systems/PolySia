import { accountSection, connections, changeConnection } from "@/generated/api/sdk.gen"
import type { AccountSectionData, Decision, Access } from "@/generated/api/types.gen"
import { policy, ReadError } from "@/platform/transport/client"
import { scaled } from "@/domain/strategy"

export type { Access, Decision }
export type Query = AccountSectionData["query"]
function verify(ok: unknown): asserts ok {
  if (!ok) throw new ReadError("Account evidence changed. Check access again.")
}
export async function offers(signal: AbortSignal) {
  const { data } = await connections(policy(signal))
  verify(new Set(data.accounts.map((a) => a.wallet)).size === data.accounts.length)
  for (const a of data.accounts) {
    verify(
      a.status !== "readable" ||
        (a.operation && a.revision > 0 && Date.parse(a.expires) > Date.now())
    )
  }
  return data
}
export async function decide(body: Decision) {
  const { data } = await changeConnection({ ...policy(), body })
  verify(
    data.operation === body.operation &&
      data.wallet === body.wallet &&
      data.session === body.session &&
      data.revision > body.revision
  )
  return data
}
export async function section(query: Query, signal: AbortSignal) {
  const { data } = await accountSection({ ...policy(signal), query })
  verify(
    data.wallet === query.wallet &&
      data.lifetime === query.lifetime &&
      data.revision === Number(query.revision) &&
      data.session === query.session &&
      data.section === query.section
  )
  const { source, balance, available, coverage } = data
  if (query.section === "funds" && coverage !== "missing") {
    verify(
      source &&
        source.wallet === query.wallet &&
        source.observed === data.observed &&
        source.cash === balance
    )
    if (coverage === "complete")
      verify(
        available !== null && scaled(available) + scaled(source.reserved) === scaled(source.cash)
      )
    else verify(available === null)
  } else verify(source === null && balance === null && available === null)
  return data
}
export function unsupported(error: unknown) {
  return error instanceof ReadError && error.status === 403
}
