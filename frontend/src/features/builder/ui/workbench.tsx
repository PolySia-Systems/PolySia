import type { ReactNode } from "react"
import type { BuilderState } from "../state/use-builder"
import { Assessment } from "./assessment"
import { DraftEditor, DraftRecovery } from "./draft"

export function Workbench({
  state,
  children,
  timing,
}: {
  state: BuilderState
  children: ReactNode
  timing?: ReactNode
}) {
  return (
    <div className="@container/workbench grid gap-4">
      <DraftRecovery state={state} />
      <div className="text-sm min-w-0">
        <Assessment state={state}>
          <DraftEditor state={state} timing={timing} />
        </Assessment>
      </div>
      <div className="grid gap-6 min-w-0 items-start @min-[57rem]:grid-cols-[minmax(0,1.25fr)_minmax(0,1fr)]">
        {children}
      </div>
    </div>
  )
}
