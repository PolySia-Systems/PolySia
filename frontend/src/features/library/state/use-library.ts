import { useQuery } from "@tanstack/react-query"
import { useState } from "react"
import { workspaceQuery, type ResearchWorkspace, type Selection } from "@/platform/workspace/query"
import { useRecord } from "@/platform/workspace/use-record"
import { usePublicText } from "@/platform/workspace/action"
export { usePublicText as useFilterText } from "@/platform/workspace/action"
import { compareSaved, updateBookmark, type Bookmark } from "../data/records"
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
      return { current: saved && fields(saved) }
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
    text: usePublicText(),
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
export type Saved = Selection
