import { QueryClient } from "@tanstack/react-query"
import {
  workspaceQuery,
  readBack,
  publishDraft,
  publishPreferences,
  type ResearchWorkspace,
} from "@/platform/workspace/query"
import { assess } from "@/features/builder/data/requests"
import { compareSaved } from "@/features/library/data/records"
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
  compare: (r: ResearchWorkspace["selections"][number]) =>
    compareSaved(r, new AbortController().signal),
}
Object.assign(window, { probe: api })
