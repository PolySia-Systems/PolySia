import { useState, type ReactNode } from "react"
import type { Board } from "../model/markets"
import type { useSample } from "../state/use-sample"
import type { Columns } from "../state/use-columns"
import { Button } from "@/components/ui/button"
import { Alert } from "@/components/ui/alert"
import {
  CalendarRange,
  ChartNoAxesCombined,
  ListFilter,
  Maximize,
  Minimize,
  Trophy,
} from "lucide-react"
import { ColumnTools } from "./columns"
import { SearchControls, BuyerPages } from "./search-controls"

export function ResearchPanel({
  discovery,
  advanced,
  onMode,
  filters,
  modeControl,
  focus,
  count,
  board,
  busy,
  columns,
  zone,
}: {
  discovery: ReturnType<typeof useSample>
  advanced: boolean
  onMode: (advanced: boolean) => void
  focus?: { active: boolean; toggle: () => void }
  filters: ReactNode
  modeControl: ReactNode
  count: number
  board?: Board
  busy: boolean
  columns: Columns
  zone: string
}) {
  const [toolsOpen, setToolsOpen] = useState(false)
  const sample = board?.discovery
  const toolsHidden =
    !toolsOpen && !discovery.pageError && sample?.window.order === "seed" && !columns.open
  return (
    <div
      id="controls"
      role="region"
      aria-label="Buyer research controls"
      data-observation={sample ? "" : undefined}
      className="mb-3 pt-0.5 flex flex-wrap items-center gap-x-2 gap-y-1 @max-[36rem]:gap-x-0 @max-[36rem]:mb-1 [@media(max-height:49rem)]:mb-2 [@media(max-height:49rem)]:pt-0 [@media(max-height:27rem)]:mb-0"
    >
      {!sample && <div id="tools">{modeControl}</div>}
      {!sample && (
        <div className="basis-full border-y py-5 @min-[46rem]:py-7 grid gap-5 @min-[57rem]:grid-cols-[3fr_2fr] @min-[57rem]:gap-10">
          <div className="grid gap-2 content-center max-w-prose">
            <h2 className="text-xl" aria-live="polite">
              {discovery.pending
                ? "Opening buyer research…"
                : discovery.uncertain
                  ? "Check the last request before searching again"
                  : discovery.directoryFailed
                    ? "Search history unavailable"
                    : discovery.unopened
                      ? "Choose another saved result"
                      : discovery.error
                        ? "Buyer search interrupted"
                        : discovery.status && !discovery.status.can_start
                          ? "Review existing searches"
                          : "Find buyers beyond the rankings"}
            </h2>
            <p className="text-sm leading-relaxed text-muted-foreground">
              Compare public activity with the Predictions leaderboard. Inspect any wallet to review
              its evidence and simulated copy results when available.
            </p>
            <p className="text-caption font-medium">
              This search places no orders and leaves your strategies unchanged.
            </p>
          </div>
          <ul className="grid gap-3 text-caption text-muted-foreground @min-[57rem]:border-s @min-[57rem]:ps-8">
            <li className="flex items-start gap-2.5">
              <CalendarRange aria-hidden className="size-4 mt-0.5 shrink-0" />
              <span>
                <strong className="text-foreground font-semibold">21 days</strong> of activity, up
                to 500 public trades
              </span>
            </li>
            <li className="flex items-start gap-2.5">
              <Trophy aria-hidden className="size-4 mt-0.5 shrink-0" />
              <span>
                Up to <strong className="text-foreground font-semibold">100 all-time</strong> and{" "}
                <strong className="text-foreground font-semibold">100 weekly</strong> leaders
              </span>
            </li>
            <li className="flex items-start gap-2.5">
              <ChartNoAxesCombined aria-hidden className="size-4 mt-0.5 shrink-0" />
              <span>
                <strong className="text-foreground font-semibold">3 pages</strong> per check,
                subject to your attempt limit
              </span>
            </li>
          </ul>
        </div>
      )}
      {sample && board && (
        <>
          <Button
            variant="ghost"
            className="hidden [@media(max-height:27rem)]:@max-[57rem]:inline-flex text-xs"
            aria-expanded={toolsOpen}
            onClick={() => setToolsOpen(!toolsOpen)}
          >
            <ListFilter aria-hidden />
            Tools
          </Button>
          <div
            className={
              "contents " + (toolsHidden ? "[@media(max-height:27rem)]:@max-[57rem]:hidden" : "")
            }
          >
            <ColumnTools
              after={
                <>
                  {focus && (
                    <Button
                      id="focus-table"
                      size="icon"
                      variant="ghost"
                      className="text-muted-foreground"
                      aria-label={focus.active ? "Exit table focus" : "Focus table"}
                      title={focus.active ? "Exit table focus · Esc" : "Focus table"}
                      onClick={focus.toggle}
                    >
                      {focus.active ? <Minimize /> : <Maximize />}
                    </Button>
                  )}
                </>
              }
              columns={columns}
              board={board}
              count={count}
              mode={{ advanced, change: onMode }}
            >
              {modeControl}
              <BuyerPages discovery={discovery} />
              {filters}
            </ColumnTools>
          </div>
        </>
      )}
      <div
        className={
          sample && !discovery.uncertain && !discovery.error
            ? "flex flex-wrap items-center max-w-full gap-x-1 @max-[36rem]:gap-x-0 text-xs has-[[aria-expanded=true]]:basis-full @min-[57rem]:has-[[aria-describedby=one-check-limit]]:border-s @min-[57rem]:has-[[aria-describedby=one-check-limit]]:ps-3"
            : "flex items-center flex-wrap gap-2 basis-full text-xs"
        }
      >
        <SearchControls discovery={discovery} zone={zone} busy={busy} />
      </div>
      {discovery.unopened && !discovery.error && (
        <Alert role="status">
          Could not verify the saved sample. Open another result in Scope and limits.
        </Alert>
      )}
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
    </div>
  )
}
