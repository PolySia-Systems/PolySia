import { initialPreferences } from "@/domain/preferences"
import { validZone } from "@/domain/instant"
import { useQuery, useQueryClient } from "@tanstack/react-query"
import {
  disputedPreferences,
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
    table_spacing: preferences.table_spacing ?? initialPreferences.table_spacing!,
  }
}
type Defaults = ReturnType<typeof options>
function settings({ period, revision, ...preferences }: Defaults) {
  return { period, revision, preferences }
}
export function useDefaults() {
  const client = useQueryClient()
  const records = useQuery({ ...workspaceQuery, select: options })
  const editor = useRecord(
    records.data!,
    ["period", "policy", "appearance", "table_spacing", "time_zone", "budget_usd", "entry_usd"],
    async (value) =>
      options(
        publishPreferences(client, await saveOptions(settings(value), settings(records.data!)))
      ),
    options
  )
  const blocked = records.isError && disputedPreferences(client)
  const amounts = assessAmounts(editor.input)
  const normalized = amounts.plan
  const zone = validZone(editor.input.time_zone)
  return {
    ...editor,
    zone,
    amounts,
    valid: !!normalized && zone && !blocked,
    readError: blocked,
    refresh: () => records.refetch(),
    pending: editor.pending && { ...editor.pending, retry: editor.pending.retry && !blocked },
    retry: () => !disputedPreferences(client) && editor.retry(),
    update: (fields: Partial<Defaults>) => editor.change({ ...editor.input, ...fields }),
    submit: () =>
      normalized && zone && !disputedPreferences(client)
        ? editor.save({ ...editor.input, ...normalized })
        : undefined,
  }
}
