import { useQuery } from "@tanstack/react-query"
import { jointList } from "@/generated/api/sdk.gen"
import type { JointListData } from "@/generated/api/types.gen"
import { policy, ReadError } from "@/platform/transport/client"

async function list(query: JointListData["query"], signal: AbortSignal) {
  const data = (await jointList({ ...policy(signal), query })).data
  if (!(
    new Set(data.accounts.map((r) => r.id)).size === data.accounts.length &&
    (!data.next_cursor || query?.cursor !== data.next_cursor) &&
    data.accounts.every(
      (r) =>
        (!query?.mode || r.mode === query.mode) &&
        (r.mode === "joint_shadow_forward") === (r.supervised !== null) &&
        Object.keys(r.members).length === 2 &&
        Object.keys(r.paused).length === 2 &&
        (r.supervised !== false || Object.values(r.paused).every(Boolean)) &&
        (!r.restore_hold || !r.supervised) &&
        Object.keys(r.members).every((key) => Object.hasOwn(r.paused, key))
    )
  ))
    throw new ReadError("Shared account directory changed. Check the original account.")
  return data
}
export function useList(cursor?: string, active = true) {
  return useQuery({
    queryKey: ["jointList", cursor],
    enabled: active,
    queryFn: ({ signal }) => list(cursor ? { cursor } : {}, signal),
    retry: false,
  })
}
