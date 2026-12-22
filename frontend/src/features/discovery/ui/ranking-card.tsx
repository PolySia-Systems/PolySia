import { useRef, type ReactNode } from "react"
import { ArrowLeft, ArrowRight } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Card } from "@/components/ui/card"
import type { Board } from "../model/markets"
import type { useRankings } from "../state/use-rankings"

export function RankingCard({
  board,
  paging,
  cursor,
  compare,
  children,
}: {
  board: Board
  paging: ReturnType<typeof useRankings>["paging"]
  cursor?: string
  compare?: ReactNode
  children: ReactNode
}) {
  const footer = useRef<HTMLElement>(null)
  const sample = board.discovery
  const count = (
    <span>
      {" "}
      {sample ? (
        board.rows.length + " shown · " + sample.basis.participants + " observed participants"
      ) : (
        <>
          {board.rows.length} {board.rows.length === 1 ? "trader" : "traders"}{" "}
          {paging.number === null ? "on this page" : "on page " + paging.number} ·{" "}
          {board.total === null ? "Total unknown" : board.total + " total"}
          {cursor && <> · {paging.distinct} distinct wallets in loaded pages</>}
        </>
      )}
    </span>
  )

  return (
    <Card
      className="overflow-clip"
      onFocusCapture={(event) => {
        const target = event.target
        if (!compare || !target.matches(":focus-visible")) return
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
        className={
          (compare ? "sticky bottom-0 z-10 bg-card py-1.5 " : "py-3 ") +
          "flex flex-wrap items-center justify-between gap-2 px-4 border-t text-caption text-muted-foreground @max-[36rem]:px-2 @max-[36rem]:text-xs"
        }
      >
        <span className={compare && !sample ? "@max-[36rem]:hidden" : undefined}>{count}</span>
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
