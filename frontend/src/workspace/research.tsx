import type { MouseEvent } from "react"
import { GitCompareArrows, Star } from "lucide-react"
import { Button } from "@/components/ui/button"
import { QuickAccess, type useStarredTraders } from "@/workspace/page-tools"

export type ResearchTools = {
  marks: ReturnType<typeof useStarredTraders>
  watch: () => void
}

export function ResearchShortcuts({
  watch,
  compare,
  disabled,
}: {
  watch: () => void
  compare: (trigger: HTMLButtonElement) => void
  disabled?: boolean
}) {
  return (
    <QuickAccess>
      <hr />
      <Button
        className="nav"
        variant="ghost"
        aria-label="Watchlist"
        title="Watchlist"
        onClick={watch}
      >
        <Star aria-hidden />
        <small>Watchlist</small>
      </Button>
      <Button
        className="nav"
        variant="ghost"
        id="rail-compare-traders"
        aria-label="Compare traders"
        title="Compare"
        disabled={disabled}
        onClick={(event: MouseEvent<HTMLButtonElement>) => compare(event.currentTarget)}
      >
        <GitCompareArrows aria-hidden />
        <small>Compare</small>
      </Button>
    </QuickAccess>
  )
}
