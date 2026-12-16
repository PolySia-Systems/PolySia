import type { ReactNode } from "react"
import type { BuilderState } from "../state/use-builder"
import { Assessment } from "./assessment"
import { DraftEditor } from "./draft"

export function Workbench({ state, children }: { state: BuilderState; children: ReactNode }) {
  return (
    <div className="@container/workbench grid gap-8 grid-cols-[minmax(0,1.3fr)_minmax(21rem,1fr)] items-start @max-[57rem]:grid-cols-1 @max-[36rem]:gap-5">
      <Assessment state={state} />
      <aside
        className={state.rulesOpen ? "contents" : "grid min-w-0 gap-6"}
        aria-label="Inactive drafts"
      >
        <div className="min-w-0 self-stretch">
          <div className={state.rulesOpen ? "@min-[57rem]:sticky @min-[57rem]:top-3" : undefined}>
            <DraftEditor state={state} />
          </div>
        </div>
        <div className={state.rulesOpen ? "col-span-full min-w-0 grid gap-6" : "contents"}>
          {children}
        </div>
      </aside>
    </div>
  )
}
