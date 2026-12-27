import { signIn, signOut } from "@/generated/api/sdk.gen"
import { policy } from "@/platform/transport/client"
import { leave, open } from "@/platform/transport/session"
export { snapshot, subscribe } from "@/platform/transport/session"

export async function enter(installation: string, code: string) {
  const result = await signIn({ ...policy(), body: { installation, code } })
  open(result.data)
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
