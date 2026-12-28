import { editable } from "@/domain/preferences"
import { validZone } from "@/domain/instant"
import { useQuery, useQueryClient } from "@tanstack/react-query"
import {
  disputedPreferences,
  preferencesQuery,
  publishPreferences,
  workspaceQuery,
  type ResearchWorkspace,
} from "@/platform/workspace/query"
import { useRecord } from "@/platform/workspace/use-record"
import { saveOptions, type Options } from "@/platform/workspace/options"
import { assessAmounts } from "@/domain/strategy"
function options({ period, revision, preferences }: ResearchWorkspace | Options) {
  return {
    period,
    revision,
    ...preferences,
    operations_refresh: preferences.operations_refresh ?? "normal",
  }
}
type Defaults = ReturnType<typeof options>
function settings({ period, revision, ...preferences }: Defaults) {
  return { period, revision, preferences }
}
export function useDefaults(active: boolean) {
  const client = useQueryClient()
  const full = useQuery({ ...workspaceQuery, enabled: false })
  const narrow = useQuery({
    ...preferencesQuery,
    enabled: active && full.isError && !disputedPreferences(client),
  })
  const records =
    narrow.data && (!full.data || narrow.data.revision >= full.data.revision) ? narrow : full
  const current = options(records.data!)
  const read = async () => {
    const { data, error } = await narrow.refetch()
    if (!data || error) throw error
    return options(data)
  }
  const editor = useRecord(
    current,
    editable,
    async (value) =>
      options(publishPreferences(client, await saveOptions(settings(value), settings(current)))),
    options,
    narrow.data ? read : undefined
  )
  const blocked = disputedPreferences(client)
  const change = narrow.data?.revision === current.revision ? narrow.data.change : undefined
  const amounts = assessAmounts(editor.input)
  const normalized = amounts.plan
  const zone = validZone(editor.input.time_zone)
  return {
    ...editor,
    zone,
    amounts,
    valid: !!normalized && zone && !blocked,
    readError: blocked,
    refresh: () => (narrow.data ? narrow.refetch() : full.refetch()),
    readHistory: () => narrow.refetch(),
    changeRecord: change,
    restoring: narrow.isFetching,
    recall: () => {
      if (!change || change.previous.revision + 1 !== current.revision || editor.dirty) return
      const previous = options(change.previous)
      editor.change({
        ...current,
        ...Object.fromEntries(editable.map((key) => [key, previous[key]])),
      })
    },
    pending: editor.pending && { ...editor.pending, retry: editor.pending.retry && !blocked },
    retry: () => !disputedPreferences(client) && editor.retry(),
    update: (fields: Partial<Defaults>) => editor.change({ ...editor.input, ...fields }),
    submit: () =>
      normalized && zone && !disputedPreferences(client)
        ? editor.save({ ...editor.input, ...normalized })
        : undefined,
  }
}
