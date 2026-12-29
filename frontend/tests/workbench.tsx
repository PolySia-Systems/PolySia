import { useState, type ReactNode } from "react"
import type { BuilderState } from "@/features/builder/state/use-builder"
import { Assessment } from "@/features/builder/ui/assessment"
import { DraftEditor, DraftRecovery } from "@/features/builder/ui/draft"
import { Button } from "@/components/ui/button"

// Test-only layout. Replace both form subtrees without replacing the feature owner.
export function Workbench({ state, children }: { state: BuilderState; children: ReactNode }) {
  const [review, setReview] = useState(false)
  return (
    <>
      <DraftRecovery state={state} />
      <Button aria-pressed={review} onClick={() => setReview(!review)}>
        Review layout
      </Button>
      {review ? (
        <section aria-label="Draft review" className="grid grid-cols-2 gap-6">
          <div>
            <DraftEditor state={state} />
          </div>
          <div>
            <Assessment state={state} />
          </div>
        </section>
      ) : (
        <div>
          <Assessment state={state} />
          <DraftEditor state={state} />
          {children}
        </div>
      )}
    </>
  )
}
