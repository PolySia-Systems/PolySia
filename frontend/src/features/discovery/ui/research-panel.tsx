import type { Board } from "../model/markets"
import type { useSample } from "../state/use-sample"
import type { Columns } from "../state/use-columns"
import { Alert } from "@/components/ui/alert"
import { Button } from "@/components/ui/button"
import { Card } from "@/components/ui/card"
import { observationTime } from "@/platform/format/time"
import { ColumnTools } from "./columns"
import { SearchControls, BuyerPages } from "./search-controls"
import { ReviewBuyers } from "./review-buyers"
import type { BuyerReturn, Target } from "@/domain/target"

export function ResearchPanel({
  discovery,
  restore,
  selected,
  build,
  board,
  busy,
  columns,
  zone,
}: {
  discovery: ReturnType<typeof useSample>
  restore?: BuyerReturn
  selected: string[]
  build: (target: Target) => void
  board?: Board
  busy: boolean
  columns: Columns
  zone: string
}) {
  const sample = board?.discovery
  const grant = discovery.status?.history.find(
    (g) => g.search === sample?.publication.reference && g.available
  )
  return (
    <Card as="section" aria-label="Advanced discovery" className="mb-4 gap-3 p-4 @max-[36rem]:p-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2>
          {sample
            ? sample.basis.additional +
              (sample.basis.additional === 1 ? " buyer" : " buyers") +
              " outside both samples"
            : "Find buyers beyond the rankings"}
        </h2>
        <Button
          disabled={
            discovery.pending ||
            busy ||
            !discovery.status?.can_start ||
            (!!discovery.trial && !discovery.assessment?.plan) ||
            discovery.directoryFailed ||
            !!discovery.uncertain
          }
          onClick={discovery.scan}
        >
          {discovery.pending
            ? "Checking public activity…"
            : discovery.limits.cycles > 2
              ? (discovery.record ? "Start or join " : "Start ") +
                discovery.limits.cycles +
                " checks" +
                (discovery.trial ? " with simulation" : "")
              : discovery.limits.cycles === 2
                ? "Start two checks"
                : discovery.record
                  ? "Start new search"
                  : sample
                    ? "Check again"
                    : "Search once"}
        </Button>
      </div>
      {sample ? (
        <>
          <p className="text-sm">
            Showing {sample.buyers.length} outside the lists
            {(board?.rows.length ?? 0) > sample.buyers.length
              ? " alongside " +
                ((board?.rows.length ?? 0) - sample.buyers.length) +
                " from the all-time board"
              : ""}
            . Select two to compare.
          </p>
          <p className="text-caption text-muted-foreground">
            Sampled {observationTime(sample.basis.observed_at, zone)} · Activity alone cannot
            establish skill. {discovery.record && "Choose Dated sample for all recorded measures."}
          </p>
        </>
      ) : (
        <p>
          Compare up to 100 all-time and 100 weekly Predictions leaders with up to 500 public trades
          from the last 21 days. Three pages per check. No trading.
        </p>
      )}
      <SearchControls discovery={discovery} zone={zone} />
      {sample && board && (
        <ReviewBuyers
          key={JSON.stringify([sample.publication, selected])}
          sample={sample}
          restore={restore}
          selected={selected}
          zone={zone}
          completed={grant?.completed}
          disabled={busy || discovery.pending || !!discovery.uncertain || discovery.directoryFailed}
          build={grant?.current && grant.phase !== "stopped" ? build : undefined}
          board={board}
        />
      )}
      {sample && <BuyerPages discovery={discovery} />}
      {sample && board && <ColumnTools columns={columns} board={board} />}
      {discovery.historical && (
        <Alert role="status">
          This grant is closed. Review saved evidence in Library or start a new search.
        </Alert>
      )}
      {!!sample?.withheld && (
        <Alert>
          {sample.withheld} buyer records withheld. Event details or timing could not be verified.
        </Alert>
      )}
    </Card>
  )
}
