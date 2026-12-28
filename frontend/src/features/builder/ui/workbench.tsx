import type { ReactNode } from "react"
import type { BuilderState } from "../state/use-builder"
import { Card } from "@/components/ui/card"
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
    <div className="@container/workbench grid gap-6">
      <DraftRecovery state={state} />
      <Card className="p-5 @max-[36rem]:p-4 @max-[24rem]:px-2.5 overflow-visible">
        <Assessment state={state}>
          <DraftEditor state={state} timing={timing} />
        </Assessment>
      </Card>
      <div className="grid gap-6 min-w-0 items-start @min-[57rem]:grid-cols-2">{children}</div>
    </div>
  )
}
