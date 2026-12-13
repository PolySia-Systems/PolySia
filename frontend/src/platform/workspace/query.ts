import { queryOptions, type QueryClient } from "@tanstack/react-query"
import * as workspace from "@/generated/workspace.cjs"
import { read, ReadError } from "@/platform/transport/read"
import { amounts } from "@/domain/strategy"
export type ResearchWorkspace = workspace.Result
type Stored = ResearchWorkspace["drafts"][number]
type Selection = ResearchWorkspace["selections"][number]
const key = (r: Selection) => r.family + ":" + r.address

// Each record advances independently. Settings revision is not a workspace version.
function checkSnapshot(data: ResearchWorkspace, previous?: ResearchWorkspace) {
  const drafts = new Map(data.drafts.map((r) => [r.id, r]))
  const selections = new Map(data.selections.map((r) => [key(r), r]))
  if (
    !amounts(data.preferences) ||
    data.revision < 0 ||
    !Number.isSafeInteger(data.revision) ||
    drafts.size !== data.drafts.length ||
    selections.size !== data.selections.length ||
    data.drafts.some(
      (d) =>
        !amounts(d) ||
        !Number.isSafeInteger(d.revision) ||
        !d.name.trim() ||
        !d.preview.trim() ||
        !selections.has("predictions:" + d.address)
    ) ||
    data.selections.some(
      (s) =>
        s.revision < 1 ||
        !Number.isSafeInteger(s.revision) ||
        s.address !== s.evidence.address ||
        (s.evidence.family !== undefined && s.family !== s.evidence.family)
    ) ||
    (previous &&
      (previous.revision > data.revision ||
        previous.drafts.some((d) => d.revision > (drafts.get(d.id)?.revision ?? 0)) ||
        previous.selections.some((s) => s.revision > (selections.get(key(s))?.revision ?? 0))))
  )
    throw new ReadError("Workspace identities or revisions could not be verified.")
  try {
    new Intl.DateTimeFormat("en", { timeZone: data.preferences.time_zone })
  } catch {
    throw new ReadError("The saved time zone is unavailable in this browser.")
  }
  return data
}
const queryKey = ["workspace"] as const
export const workspaceQuery = queryOptions({
  queryKey,
  queryFn: async ({ signal, client }): Promise<ResearchWorkspace> =>
    checkSnapshot(
      await read(workspace, {}, signal),
      client.getQueryData<ResearchWorkspace>(queryKey)
    ),
  staleTime: Infinity,
  refetchOnWindowFocus: "always",
  refetchOnReconnect: "always",
  retryOnMount: false,
  networkMode: "always",
})
export async function readBack(client: QueryClient) {
  await client.cancelQueries({ queryKey })
  return client.fetchQuery({ ...workspaceQuery, staleTime: 0 })
}
export async function publishDraft(client: QueryClient, draft: Stored) {
  await client.cancelQueries({ queryKey })
  client.setQueryData<ResearchWorkspace>(queryKey, (old) => {
    if (!old || old.drafts.some((r) => r.id === draft.id && r.revision >= draft.revision))
      return old
    return { ...old, drafts: [draft, ...old.drafts.filter((r) => r.id !== draft.id)] }
  })
  return client.getQueryData<ResearchWorkspace>(queryKey)?.drafts.find((r) => r.id === draft.id)
}
