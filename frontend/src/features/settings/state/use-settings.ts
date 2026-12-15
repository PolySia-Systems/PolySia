import { useQuery, useQueryClient } from "@tanstack/react-query"
import {
  publishPreferences,
  workspaceQuery,
  type ResearchWorkspace,
} from "@/platform/workspace/query"
import { useRecord } from "@/platform/workspace/use-record"
import { saveOptions, type Options } from "../data/options"
import { amounts } from "@/domain/strategy"
function options({ period, revision, preferences }: ResearchWorkspace | Options) {
  return { period, revision, ...preferences }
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
    ["period", "policy", "appearance", "time_zone", "budget_usd", "entry_usd"],
    async (value) => options(publishPreferences(client, await saveOptions(settings(value)))),
    options
  )
  const normalized = amounts(editor.input)
  let zone = true
  try {
    new Intl.DateTimeFormat("en", { timeZone: editor.input.time_zone })
  } catch {
    zone = false
  }
  return {
    ...editor,
    zone,
    valid: !!normalized && zone,
    update: (fields: Partial<Defaults>) => editor.change({ ...editor.input, ...fields }),
    submit: () =>
      normalized && zone ? editor.save({ ...editor.input, ...normalized }) : undefined,
  }
}
