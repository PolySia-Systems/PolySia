// Build-time substitution for one isolated test. No production import, switch or route.
import { Workspace } from "@/workspace/shell"
import { TraderDetails } from "@/features/discovery/ui/evidence"
import { Rankings } from "@/features/discovery/ui/rankings"
import { useRankings } from "@/features/discovery/state/use-rankings"
import type { Period } from "@/features/discovery/model/markets"

export function Discovery({ savedPeriod }: { savedPeriod: Period }) {
  const {
    query: { data: board },
    active,
    inspect,
    sortBy,
    comparison,
  } = useRankings(savedPeriod)
  return (
    <Workspace source={board?.source}>
      <h1>Wallet inspection</h1>
      {board && active && (
        <>
          <section aria-label="Inspection">
            <TraderDetails board={board} row={active} selection={comparison} />
          </section>
          <Rankings
            board={board}
            selection={comparison}
            active={active.address}
            inspect={inspect}
            sortBy={sortBy}
          />
        </>
      )}
    </Workspace>
  )
}
