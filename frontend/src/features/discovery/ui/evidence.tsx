import { instant } from "@/domain/instant"
import type { Standing } from "../state/use-standing"
import { Profile } from "./standing"
import { nameOf } from "@/domain/wallet"
import { comparisonLimit, type Selection } from "../state/comparison"
import { observationTime } from "@/platform/format/time"
import { ArrowUpRight, CircleHelp, Info, Plus, Check, X } from "lucide-react"
import { Button } from "@/components/ui/button"
import {
  Sheet,
  SheetContent,
  SheetTitle,
  SheetDescription,
  SheetHeader,
  SheetTrigger,
} from "@/components/ui/sheet"
import { rankingLabel } from "../model/scope"
import { MetricValue } from "@/financial/values"
import { WalletAddress, Identity } from "@/financial/identity"
import type { ReactNode } from "react"
import {
  presentation,
  metrics,
  metricNames,
  metricOptions,
  type Board,
  type Trader,
} from "@/features/discovery/model/markets"

function TraderEvidence({ board, row, action }: { board: Board; row: Trader; action?: ReactNode }) {
  const visible = metricOptions(board.family)
  return (
    <>
      <div className="flex min-h-target items-center gap-3 @max-[22rem]:flex-wrap [&>span:first-child]:me-auto">
        <Identity row={row} />
        <span
          data-rank={row.rank}
          className="shrink-0 rounded-md bg-picked px-2 py-1 text-compact text-primary font-semibold"
        >
          Rank {row.rank ?? "unknown"}
        </span>
        {action}
      </div>
      <WalletAddress key={row.address} address={row.address} />
      <dl
        className={action ? "flex flex-wrap gap-4" : "flex flex-wrap gap-4 mt-1 border-t pt-4 mb-5"}
      >
        {visible.map((metric) => (
          <div key={metric} className="flex-auto min-w-0 @max-[18rem]:basis-full">
            <dt className="text-compact text-muted-foreground">
              {metrics[metric]} · {board.definitions[metric].unit}
            </dt>
            <dd
              className={
                action
                  ? "mt-1 text-base font-semibold wrap-anywhere tabular-nums"
                  : "mt-1 text-[clamp(1rem,1.3vw,1.25rem)] font-semibold tracking-tight wrap-anywhere tabular-nums"
              }
            >
              <MetricValue kind={presentation[metric]} value={row[metric]} />
            </dd>
          </div>
        ))}
      </dl>
    </>
  )
}

export function TraderDetails({
  board,
  row,
  selection,
  research,
  zone,
  children,
}: {
  board: Board
  row: Trader
  selection: Selection
  research: Standing
  zone: string
  children?: React.ReactNode
}) {
  const { toggle, canToggle, rowSelection } = selection
  const added = !!rowSelection[row.address]
  const disabled = !canToggle(row.address)
  return (
    <>
      <TraderEvidence board={board} row={row} />
      {children}
      <p className="text-caption text-muted-foreground">{board.definitions.pnl.meaning}</p>
      <Button
        className="mt-4 w-full whitespace-normal"
        variant={added ? "outline" : "default"}
        disabled={disabled}
        onClick={() => toggle(row.address)}
      >
        {added ? <Check data-icon="inline-start" /> : <Plus data-icon="inline-start" />}
        {added
          ? "Remove from comparison"
          : disabled
            ? comparisonLimit + " traders selected"
            : "Add to comparison"}
      </Button>
      <Profile research={research} zone={zone} address={row.address} />
    </>
  )
}

export function EvidenceSheet({ board, zone }: { board: Board; zone: string }) {
  return (
    <Sheet>
      <SheetTrigger
        render={
          <Button
            variant="ghost"
            size="responsive"
            className="text-muted-foreground"
            title="How rankings work"
            aria-label="How rankings work"
          />
        }
      >
        <CircleHelp data-icon="inline-start" />
        <span>How rankings work</span>
        <ArrowUpRight data-icon="inline-end" />
      </SheetTrigger>
      <SheetContent className="w-full max-w-[30rem]" side="right">
        <SheetHeader>
          <SheetTitle>How rankings work</SheetTitle>
          <SheetDescription>{rankingLabel(board)}</SheetDescription>
        </SheetHeader>
        <div className="text-sm text-muted-foreground leading-relaxed wrap-anywhere [&>h3]:mt-5 [&>h3]:mb-1">
          <p className="flex gap-3 items-start bg-muted rounded-lg p-4 text-foreground [&>svg]:shrink-0">
            <Info aria-hidden="true" size={18} />
            Rank measures reported performance or activity. It cannot tell you whether copying a
            trader fits your budget.
          </p>
          {metricOptions(board.family).map((key) => (
            <section className="mt-5" key={key}>
              <h3 className="mb-1">
                {metricNames[key]} ({board.definitions[key].unit})
              </h3>
              <p>{board.definitions[key].meaning}</p>
            </section>
          ))}
          <h3>Coverage</h3>
          <p>{board.coverage} A dash means the source supplied no value.</p>
          <h3>Source</h3>
          <p>{board.source}</p>
          <h3>Observed</h3>
          <p>{observationTime(board.observed_at, zone, true)}</p>
          <h3>Provider timestamp</h3>
          <p>
            {board.provider_at ? observationTime(board.provider_at, zone, true) : "Unavailable"}
          </p>
        </div>
      </SheetContent>
    </Sheet>
  )
}

export function Comparison({
  board,
  selection,
  zone,
  research,
  build,
}: {
  board: Board
  selection: Selection
  zone: string
  research: Standing
  build: () => void
}) {
  const { picks, toggle } = selection
  const clocks = new Set(
    picks.map((p) => [instant(p.board.observed_at), instant(p.board.provider_at)].join("/"))
  )
  const sorts = new Set(picks.map((p) => p.board.sort))
  return (
    <>
      <SheetHeader>
        <SheetTitle>Compare traders</SheetTitle>
        <SheetDescription>
          {rankingLabel(board)}. Choose up to {comparisonLimit} wallets. Picks stay in this tab.
        </SheetDescription>
        {clocks.size > 1 && (
          <p className="text-caption text-warning">
            Observed at different times. Compare snapshots only, without a common ranking clock.
          </p>
        )}
        {sorts.size > 1 && (
          <p className="text-caption text-warning">
            Ranks use different metrics. Compare only like measures.
          </p>
        )}
      </SheetHeader>
      {picks.length === 0 && (
        <p className="text-caption text-muted-foreground">
          Use the checkboxes next to traders to compare them here.
        </p>
      )}
      {picks.map(({ row, board: source }) => (
        <section className="py-3 border-t" key={row.address}>
          <p className="text-caption text-muted-foreground wrap-anywhere">
            {source.source} · Rank by {metrics[source.sort]} · {source.stale ? "Stale · " : ""}
            {observationTime(source.observed_at, zone, true)}
          </p>
          <TraderEvidence
            board={source}
            row={row}
            action={
              <Button
                size="icon"
                variant="ghost"
                aria-label={"Remove " + nameOf(row)}
                onClick={() => toggle(row.address)}
              >
                <X />
              </Button>
            }
          />
          <Profile research={research} zone={zone} address={row.address} />
        </section>
      ))}
      {picks.length > 0 && (
        <>
          <p className="text-caption text-muted-foreground">
            {board.definitions.pnl.meaning} Ranking alone cannot establish copy suitability.
          </p>
          {board.family === "predictions" ? (
            <Button className="w-full whitespace-normal" onClick={build}>
              Check budget in Builder
            </Button>
          ) : (
            <p>Budget checks and drafts are available for Predictions only.</p>
          )}
        </>
      )}
    </>
  )
}
