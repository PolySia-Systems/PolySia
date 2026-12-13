import type { ReactNode } from "react"
import type { BuilderState } from "../state/use-builder"
import { Assessment } from "./assessment"
import { DraftEditor } from "./draft"

export function Workbench({ state, children }: { state: BuilderState; children: ReactNode }) {
  return (
    <div className="grid gap-8 grid-cols-[minmax(0,1.3fr)_minmax(21rem,1fr)] items-start @max-[57rem]:grid-cols-1 @max-[36rem]:gap-5">
      <Assessment state={state} />
      <aside className="grid min-w-0 gap-6" aria-label="Inactive drafts">
        <DraftEditor state={state} />
        {children}
      </aside>
    </div>
  )
}
