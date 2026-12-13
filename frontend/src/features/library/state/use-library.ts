import { useQuery, useQueryClient } from "@tanstack/react-query"
import { useState } from "react"
import {
  publishPreferences,
  workspaceQuery,
  type ResearchWorkspace,
  type Selection,
} from "@/platform/workspace/query"
import { useRecord } from "./use-record"
import {
  compareSaved,
  saveOptions,
  updateBookmark,
  type Bookmark,
  type Options,
} from "../data/records"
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
const selections = (w: ResearchWorkspace) => w.selections
export function useSaved() {
  return useQuery({ ...workspaceQuery, select: selections })
}
function fields({ family, address, revision, label, note, visible }: Selection): Bookmark {
  return { family, address, revision, label, note, visible }
}
export function useBookmark(record: Selection) {
  const editor = useRecord(
    fields(record),
    ["label", "note", "visible"],
    (value) => updateBookmark(value, record.name),
    (w) => {
      const saved = w.selections.find(
        (r) => r.address === record.address && r.family === record.family
      )
      return saved && fields(saved)
    }
  )
  const [show, setShow] = useState(false)
  const comparison = useQuery({
    queryKey: ["selection-review", record.family, record.address, record.saved_at],
    queryFn: ({ signal }) => compareSaved(record, signal),
    enabled: false,
    retry: false,
    networkMode: "always",
  })
  return {
    ...editor,
    comparison,
    show,
    review: () => {
      setShow(true)
      void comparison.refetch()
    },
    update: (fields: Partial<Pick<Bookmark, "visible" | "note" | "label">>) =>
      editor.change({ ...editor.input, ...fields }),
  }
}
export type Editor = ReturnType<typeof useDefaults> | ReturnType<typeof useBookmark>
export type Saved = Selection
