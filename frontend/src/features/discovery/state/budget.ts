import { assess, type Assessment } from "@/platform/workspace/assessment"
import { useState } from "react"
import type { Plan } from "@/domain/strategy"
import type { Scope } from "../model/scope"
import { fetchBoard } from "../data/board"
import type { Board } from "../model/markets"

export type Batch = {
  board: Board
  result?: Assessment
  duplicate: number
  skipped: number
  unscreened: number
}

// The visit owns completed pages and exact inputs. The panel owns its cancellable request.
export function useBudgetVisit({ family, category, period, sort }: Scope) {
  const key = JSON.stringify([family, category, period, sort])
  const [values, edit] = useState<Plan>({
    budget_usd: "",
    entry_usd: "",
    policy: "hold_to_resolution",
  })
  const [saved, remember] = useState<{ key: string; batches: Batch[] }>()
  return {
    values,
    edit,
    batches: saved?.key === key ? saved.batches : [],
    show: (batches: Batch[]) => remember({ key, batches }),
  }
}

export const pageLimit = 4
export class SearchIssue extends Error {}

export async function screen(
  scope: Scope,
  plan: Plan,
  previous: Batch[],
  signal: AbortSignal
): Promise<Batch> {
  const cursor = previous.at(-1)?.board.next_cursor ?? undefined
  if (
    scope.family !== "predictions" ||
    previous.length >= pageLimit ||
    (previous.length && !cursor)
  )
    throw new SearchIssue("This search has reached its limit.")
  const board = await fetchBoard({ ...scope, cursor }, signal)
  signal.throwIfAborted()
  if (
    board.stale ||
    (board.next_cursor && previous.some((p) => p.board.next_cursor === board.next_cursor))
  )
    throw new SearchIssue("This ranking is stale or repeats a page. Refresh the search.")
  const seen = new Set(previous.flatMap((p) => p.board.rows.map((r) => r.address)))
  const unseen = board.rows.filter((r) => !seen.has(r.address))
  const candidates = unseen.filter((r) => r.volume !== null && /[1-9]/.test(r.volume))
  const addresses = candidates.slice(0, 3).map((r) => r.address)
  const result = addresses.length ? await assess({ addresses, plan, signal }) : undefined
  signal.throwIfAborted()
  return {
    board,
    result,
    duplicate: board.rows.length - unseen.length,
    skipped: unseen.length - candidates.length,
    unscreened: candidates.length - addresses.length,
  }
}
