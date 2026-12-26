import { QueryClient } from "@tanstack/react-query"
import {
  workspaceQuery,
  readBack,
  publishDraft,
  publishPreferences,
  type ResearchWorkspace,
} from "@/platform/workspace/query"
import { preview } from "@/features/shared/data/accounts"
import { assess } from "@/features/builder/data/requests"
import { refused } from "@/platform/transport/client"
import { updateBookmark, type Bookmark, compareSaved } from "@/features/library/data/records"
const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
const api = {
  cold: () => new QueryClient().fetchQuery(workspaceQuery),
  refresh: () => client.fetchQuery({ ...workspaceQuery, staleTime: 0 }),
  cancel: () => client.cancelQueries({ queryKey: workspaceQuery.queryKey }),
  reconcile: () => readBack(client),
  cached: () => client.getQueryData<ResearchWorkspace>(workspaceQuery.queryKey)!,
  draft: (d: ResearchWorkspace["drafts"][number]) => publishDraft(client, d),
  defaults: (d: ResearchWorkspace) => publishPreferences(client, d),
  assess,
  preview,
  edit: async (body: Bookmark) => {
    try {
      await updateBookmark(body, "Measured")
      return "committed"
    } catch (error) {
      return (refused(error) ? "refused" : "unknown") + " " + (error as Error).message
    }
  },
  compare: (r: ResearchWorkspace["selections"][number]) =>
    compareSaved(r, new AbortController().signal),
}
Object.assign(window, { probe: api })
