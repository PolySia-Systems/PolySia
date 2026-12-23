import { useState, type ReactNode } from "react"
import { ids } from "../model/columns"
import type { Board } from "../model/markets"
import type { useSample } from "../state/use-sample"
import type { Columns } from "../state/use-columns"
import { Button } from "@/components/ui/button"
import { Alert } from "@/components/ui/alert"
import { ListFilter, ListOrdered, Maximize, Minimize, TableProperties } from "lucide-react"
import { Segments, toolbar } from "@/components/controls"
import { ColumnTools } from "./columns"
import { SearchControls, BuyerPages } from "./search-controls"

export function ResearchPanel({
  heading,
  discovery,
  advanced,
  onMode,
  compare,
  filters,
  focus,
  count,
  board,
  busy,
  columns,
  zone,
}: {
  heading: ReactNode
  discovery: ReturnType<typeof useSample>
  advanced: boolean
  onMode: (advanced: boolean) => void
  compare: ReactNode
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
  const inline = sample && discovery.record && !discovery.uncertain && !discovery.error
  // In Standard the sample context fills the space used by field tabs in Advanced.
  const secondLine = inline && !advanced && !focus?.active
  return (
    <section
      aria-label="Buyer research controls"
      className="mb-1 [@media(max-height:27rem)]:mb-0 [@media(max-height:47rem)]:@min-[57rem]:mb-0"
    >
      <div className="flex flex-wrap items-center gap-x-2 gap-y-1 @max-[57rem]:gap-y-0 [@media(max-height:47rem)]:gap-y-0 @max-[36rem]:gap-x-0.5 @max-[22rem]:gap-x-0">
        {heading && (
          <div className="me-auto @max-[23rem]:[&_h1+span]:hidden @min-[57rem]:me-3">{heading}</div>
        )}
        {focus?.active && (
          <h1 className="sr-only @min-[57rem]:not-sr-only @min-[57rem]:me-3 text-xl font-semibold tracking-tight">
            Trader discovery
          </h1>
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
            {/* The same controls form a separate tool row on desktop and
                flank the title and mode selector on narrow screens. */}
            <div
              className={
                "flex items-center gap-2 min-w-0 flex-wrap @max-[57rem]:contents " +
                (secondLine ? "order-4 ms-auto " : "order-3 basis-full ") +
                (toolsOpen || discovery.pageError || sample.window.order !== "seed" || columns.open
                  ? ""
                  : "[@media(max-height:27rem)]:@max-[57rem]:hidden")
              }
            >
              {advanced && <ColumnTools columns={columns} board={board} count={count} />}
              {filters}
              <BuyerPages discovery={discovery} />
              {focus && (
                <Button
                  id="focus-table"
                  size="icon"
                  variant="ghost"
                  className="text-muted-foreground ms-auto @max-[57rem]:ms-0"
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
        {heading && <span aria-hidden className="basis-full @min-[57rem]:hidden" />}
        <Segments
          label="Discovery mode"
          className={
            toolbar.group +
            (sample ? " order-1 ms-auto @max-[57rem]:ms-0 @max-[57rem]:me-auto" : " me-auto")
          }
          itemClassName={
            toolbar.option +
            " data-pressed:shadow-none! @max-[36rem]:[&_svg]:hidden @max-[22rem]:px-1! @max-[36rem]:text-xs!"
          }
          icons={{
            standard: <ListOrdered aria-hidden />,
            advanced: <TableProperties aria-hidden />,
          }}
          value={advanced ? "advanced" : "standard"}
          options={{ standard: "Standard", advanced: "Advanced" }}
          onChange={(mode) => onMode(mode === "advanced")}
        />
        <div
          className={
            secondLine
              ? "contents @min-[57rem]:flex @min-[57rem]:basis-2/3 @min-[57rem]:grow @min-[57rem]:items-center @min-[57rem]:flex-wrap @min-[57rem]:order-3 @min-[57rem]:[&>[role=status]]:border-0 @min-[57rem]:[&>[role=status]]:ps-0 @min-[57rem]:has-[[aria-expanded=true]]:basis-full"
              : inline
                ? "contents"
                : "flex items-center flex-wrap gap-2 order-last basis-full text-xs"
          }
        >
          <SearchControls discovery={discovery} zone={zone} busy={busy} />
        </div>
        <div className="order-2">{compare}</div>
      </div>
      {!sample && (
        <div className="grid gap-1 my-4">
          <h2>
            {discovery.pending ? "Opening buyer research…" : "Find buyers beyond the rankings"}
          </h2>
          <p className="max-w-prose text-sm text-muted-foreground">
            Open a saved sample or run a check to see {ids.length} columns of trader activity,
            exposure and simulated copy results. Each check compares up to 100 all-time and 100
            weekly Predictions leaders with up to 500 public trades over 21 days. Three pages per
            check. No trading.
          </p>
        </div>
      )}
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
