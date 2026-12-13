// Build-time substitution for one isolated test. No production import, switch or route.
import { Workspace } from "@/components/workspace"
import { TraderDetails } from "@/components/evidence"
import { Rankings } from "@/components/rankings"
import { useRankings } from "@/use-rankings"
import type { Period } from "@/market"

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
