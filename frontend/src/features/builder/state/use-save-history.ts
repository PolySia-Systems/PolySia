import { useState } from "react"
import { useAction } from "@/platform/workspace/action"
import { receipt, type Saved } from "../data/requests"

export type { Saved }
export function useSaveHistory(draft: Saved) {
  const [revision, choose] = useState(String(draft.revision))
  const [proof, show] = useState<Awaited<ReturnType<typeof receipt>>>()
  const check = useAction(async (number: number) => {
    show(undefined)
    const result = await receipt(draft.id, number)
    if (number === draft.revision && result && draft.terms_id !== result.terms_id)
      throw new Error(
        "The current terms differ from the saved evidence. Check again before acting."
      )
    show(result)
  })
  return { revision, choose, proof, show, check }
}
