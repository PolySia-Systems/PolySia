import { useRef, type ReactNode } from "react"
import { observationTime } from "@/platform/format/time"
import { ArrowLeft, ArrowRight, Database } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Card } from "@/components/ui/card"
import type { Board } from "../model/markets"
import type { useRankings } from "../state/use-rankings"

export function RankingCard({
  board,
  paging,
  cursor,
  countShown,
  contained,
  zone,
  duration,
  notes,
  compare,
  children,
}: {
  board: Board
  paging: ReturnType<typeof useRankings>["paging"]
  countShown: number
  contained?: boolean
  zone: string
  duration?: string
  notes?: ReactNode
  cursor?: string
  compare?: ReactNode
  children: ReactNode
}) {
  const footer = useRef<HTMLElement>(null)
  const sample = board.discovery
  // Sticky offsets can round past the viewport at fractional row heights.
  // Keep the controls inside the edge and paint the last pixel with the card fill.
  const dockStyle = "sticky bottom-px z-10 bg-card shadow-[0_1px_0_var(--part-card-fill)] "
  const count = sample ? (
    <div className="flex-1 min-w-0 flex items-center justify-between gap-x-3 gap-y-0.5 flex-wrap tabular-nums text-xs leading-tight">
      <span className="inline-flex items-center gap-1.5">
        <Database aria-hidden className="size-3.5 shrink-0 @max-[36rem]:hidden" />
        <span>
          <strong className="font-medium text-foreground">
            {countShown}
            {countShown !== board.rows.length && " of " + board.rows.length}
            {board.rows.length === 1 ? " trader" : " traders"}
          </strong>
          {board.coverage.startsWith("Synthetic sample") && <span> · Synthetic sample</span>}
          <span className="@max-[52rem]:sr-only"> · Predictions</span>
          <span className="@max-[52rem]:sr-only">
            {" "}
            · {observationTime(sample.basis.observed_at, zone)}
          </span>
        </span>
      </span>
      <span className="me-auto @min-[60rem]:mx-auto">
        <span className={compare ? "@max-[36rem]:sr-only" : undefined}>
          <span className="@max-[36rem]:sr-only">Trader in </span>USDC ·{" "}
        </span>
        <span className="text-foreground font-medium">
          Copy · {duration && duration + " total · "}
        </span>
        USD sim.
      </span>
    </div>
  ) : (
    <span>
      {board.rows.length} {board.rows.length === 1 ? "trader" : "traders"}{" "}
      {paging.number === null ? "on this page" : "on page " + paging.number} ·{" "}
      {board.total === null ? "Total unknown" : board.total + " total"}
      {cursor && <> · {paging.distinct} distinct wallets in loaded pages</>}
    </span>
  )

  return (
    <Card
      data-rankings=""
      className={
        sample
          ? "overflow-clip rounded-none! border-x-0 bg-transparent shadow-none " +
            (contained ? "h-full" : "")
          : "overflow-clip"
      }
      onFocusCapture={(event) => {
        const target = event.target
        if ((!compare && !sample) || !target.matches(":focus-visible")) return
        // Browser focus scrolling only checks the viewport, ignoring the sticky actions.
        requestAnimationFrame(() => {
          const bar = footer.current
          if (!bar || target !== document.activeElement || bar.contains(target)) return
          const box = target.getBoundingClientRect()
          const dock = bar.getBoundingClientRect()
          if (box.bottom > dock.top && box.top < dock.bottom)
            target.scrollIntoView({ block: "center", inline: "nearest", behavior: "instant" })
        })
      }}
    >
      {children}
      {compare && !sample && (
        <p className="px-3 py-2 text-xs text-muted-foreground border-t @min-[36rem]:hidden">
          {count}
        </p>
      )}
      <footer
        ref={footer}
        data-sample-notes={sample && !compare ? "" : undefined}
        role={sample ? "region" : undefined}
        aria-label={sample ? "Sample information" : undefined}
        className={
          sample
            ? dockStyle +
              "shrink-0 border-t flex items-center min-h-target gap-2 text-muted-foreground @max-[36rem]:gap-1" +
              (compare ? " py-1" : " [@media(max-height:27rem)]:static")
            : (compare ? dockStyle + "py-1.5 " : "py-3 ") +
              "flex flex-wrap items-center justify-between gap-2 px-4 border-t text-caption text-muted-foreground @max-[36rem]:px-2 @max-[36rem]:text-xs"
        }
      >
        {sample ? (
          count
        ) : (
          <span className={compare ? "@max-[36rem]:hidden" : undefined}>{count}</span>
        )}
        {notes}
        {compare}
        {!sample && (
          <div className="flex gap-2">
            <Button
              variant="outline"
              size="icon"
              disabled={!cursor}
              aria-label="Previous page"
              onClick={paging.previous}
            >
              <ArrowLeft className="rtl:-scale-x-100" />
            </Button>
            <Button
              variant="outline"
              size="icon"
              disabled={!paging.canAdvance}
              aria-label="Next page"
              onClick={paging.advance}
            >
              <ArrowRight className="rtl:-scale-x-100" />
            </Button>
          </div>
        )}
      </footer>
    </Card>
  )
}
