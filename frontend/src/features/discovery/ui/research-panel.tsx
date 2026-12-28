import { useState, type ReactNode } from "react"
import { ids } from "../model/columns"
import type { Board } from "../model/markets"
import type { useSample } from "../state/use-sample"
import type { Columns } from "../state/use-columns"
import { Button } from "@/components/ui/button"
import { Alert } from "@/components/ui/alert"
import { ListFilter, Maximize, Minimize } from "lucide-react"
import { ColumnTools } from "./columns"
import { SearchControls, BuyerPages } from "./search-controls"

export function ResearchPanel({
  discovery,
  advanced,
  onMode,
  filters,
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
    <section
      aria-label="Buyer research controls"
      className="mb-3 pt-0.5 flex flex-wrap items-center gap-x-2 gap-y-1 [@media(max-height:49rem)]:mb-2 [@media(max-height:49rem)]:pt-0 [@media(max-height:27rem)]:mb-0"
    >
      {!sample && (
        <div className="grid gap-2 max-w-prose mt-4 mb-2">
          <h2 className="font-semibold text-lg tracking-tight">
            {discovery.pending ? "Opening buyer research…" : "Find buyers beyond the rankings"}
          </h2>
          <p className="text-sm text-muted-foreground">
            Compare trader activity, exposure and simulated copy results across {ids.length}{" "}
            columns. Open saved research under Scope and limits, or run a public check.
          </p>
          <p className="text-caption text-muted-foreground">
            Each check compares up to 100 all-time and 100 weekly Predictions leaders with up to 500
            public trades over 21 days. Three pages per check. No trading.
          </p>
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
              "flex flex-auto items-center gap-2 min-w-0 flex-wrap @max-[36rem]:gap-1 " +
              (toolsHidden ? "[@media(max-height:27rem)]:@max-[57rem]:hidden" : "")
            }
          >
            <ColumnTools
              columns={columns}
              board={board}
              count={count}
              mode={{ advanced, change: onMode }}
            >
              <BuyerPages discovery={discovery} />
              {filters}
            </ColumnTools>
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
          </div>
        </>
      )}
      <div
        className={
          sample && !discovery.uncertain && !discovery.error
            ? "flex flex-wrap items-center max-w-full gap-x-1 text-xs has-[[aria-expanded=true]]:basis-full"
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
    </section>
  )
}
