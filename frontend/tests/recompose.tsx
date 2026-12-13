import { useStanding } from "@/features/discovery/state/use-standing"
// Build-time substitution for one isolated test. No production import, switch or route.
import { WorkspaceTools } from "@/workspace/shell"
import { TraderDetails } from "@/features/discovery/ui/evidence"
import { Rankings } from "@/features/discovery/ui/rankings"
import { useRankings } from "@/features/discovery/state/use-rankings"
import type { Period } from "@/features/discovery/model/markets"

export function Discovery({ savedPeriod, zone }: { savedPeriod: Period; zone: string }) {
  const {
    query: { data: board },
    active,
    inspect,
    sortBy,
    comparison,
    page,
  } = useRankings(savedPeriod)
  const research = useStanding(page)
  return (
    <>
      <WorkspaceTools source={board?.source} />
      <h1>Wallet inspection</h1>
      {board && active && (
        <>
          <section aria-label="Inspection">
            <TraderDetails
              board={board}
              row={active}
              selection={comparison}
              research={research}
              zone={zone}
            />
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
    </>
  )
}
