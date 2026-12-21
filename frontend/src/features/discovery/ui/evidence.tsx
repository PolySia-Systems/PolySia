import { chartAmount } from "@/financial/decimal"
import { Badge } from "@/components/ui/badge"
import { Alert } from "@/components/ui/alert"
import { ItemGroup, Item, ItemContent, ItemActions } from "@/components/ui/item"
import { instant } from "@/domain/instant"
import type { Standing } from "../state/use-standing"
import { Profile } from "./standing"
import { FollowerCheck } from "./follower"
import { nameOf, walletSet, type WalletSet } from "@/domain/wallet"
import { comparisonLimit, type Selection } from "../state/comparison"
import { observationTime, providerTime } from "@/platform/format/time"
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
import { useCallback, useState, type ReactNode } from "react"
import {
  presentation,
  metrics,
  metricNames,
  metricOptions,
  type Board,
  type Trader,
} from "@/features/discovery/model/markets"

// Keep contextual actions identifiable when their original heading leaves the screen.
export function useAboveViewport(requireWhole = false) {
  const [above, setAbove] = useState(false)
  const observe = useCallback(
    (node: HTMLElement | null) => {
      if (!node) return
      const observer = new IntersectionObserver(
        ([entry]) => {
          setAbove(
            requireWhole
              ? entry.boundingClientRect.top < 0
              : !entry.isIntersecting && entry.boundingClientRect.bottom <= 0
          )
        },
        { threshold: requireWhole ? [0, 1] : 0 }
      )
      observer.observe(node)
      return () => observer.disconnect()
    },
    [requireWhole]
  )
  return [above, observe] as const
}

type Measures = Partial<Record<Board["sort"], number>>
function TraderEvidence({
  board,
  row,
  action,
  wallets,
  scale,
  observeIdentity,
}: {
  observeIdentity?: React.Ref<HTMLDivElement>
  board: Board
  row: Trader
  action?: ReactNode
  wallets?: WalletSet
  scale?: Measures
}) {
  const buyer = board.discovery?.buyers.find((b) => b.address === row.address)
  return (
    <>
      <div
        ref={observeIdentity}
        className="flex items-center min-h-target gap-2 [&>span:first-child]:me-auto"
      >
        <Identity row={row} />
        <Badge data-rank={row.rank}>
          {buyer ? "Event buyer" : <>Rank {row.rank ?? "unknown"}</>}
        </Badge>
        {action}
      </div>
      <WalletAddress compact wallets={wallets} key={row.address} address={row.address} />
      {buyer && (
        <div className="text-caption mt-2 wrap-anywhere">
          <strong>Outside both sampled lists. Rank not checked in this sample.</strong>
          <p>
            Buy observed in {buyer.event} · {observationTime(buyer.at, "UTC", true)}. {buyer.events}{" "}
            sampled {buyer.events === 1 ? "event" : "events"} identified.{" "}
            {buyer.unattributed_buy_at && (
              <>
                Event unknown for a buy at {observationTime(buyer.unattributed_buy_at, "UTC", true)}
                .{" "}
              </>
            )}
            Check the official standing before saving.
          </p>
        </div>
      )}
      <dl
        className={
          action
            ? "grid gap-x-3 grid-cols-2 @max-[18rem]:grid-cols-1 @min-[54rem]:grid-cols-1 @min-[54rem]:divide-y"
            : "grid gap-2 mt-3 mb-2"
        }
      >
        {metricOptions(board.family)
          .toSorted((a, b) => Number(b === board.sort) - Number(a === board.sort))
          .map((metric) => {
            const maximum = scale?.[metric]
            const amount = chartAmount(row[metric])
            return (
              <div
                key={metric}
                className={
                  action
                    ? "min-w-0 @min-[54rem]:py-3"
                    : metric === board.sort
                      ? "min-w-0"
                      : "flex items-baseline gap-1 flex-wrap justify-between border-t pt-2 min-w-0"
                }
              >
                <dt className="text-caption text-muted-foreground">
                  {metrics[metric]} · {board.definitions[metric].unit}
                </dt>
                <dd
                  className={
                    !action && metric === board.sort
                      ? "font-semibold tabular-nums mt-1 text-2xl @min-[19rem]:text-3xl @min-[24rem]:text-4xl tracking-tight wrap-anywhere"
                      : "font-semibold text-base tabular-nums wrap-anywhere @min-[54rem]:text-2xl"
                  }
                >
                  <MetricValue kind={presentation[metric]} value={row[metric]} />
                  {maximum !== undefined && amount !== null && (
                    <span
                      aria-hidden
                      className="block h-1 rounded-full bg-muted @max-[22rem]:hidden @min-[54rem]:mt-2"
                    >
                      <span
                        className="block rounded-full h-full bg-primary"
                        style={{ width: (amount / maximum) * 100 + "%" }}
                      />
                    </span>
                  )}
                </dd>
              </div>
            )
          })}
      </dl>
    </>
  )
}

import type { Columns } from "../state/use-columns"
import { ColumnEvidence } from "./columns"

export function TraderDetails({
  columns,
  board,
  row,
  selection,
  research,
  zone,
  tryBuy,
  reviewTarget,
  chartFirst,
  children,
}: {
  board: Board
  row: Trader
  selection: Selection
  research: Standing
  zone: string
  tryBuy?: () => void
  reviewTarget?: boolean
  chartFirst?: boolean
  columns?: Columns
  children?: React.ReactNode
}) {
  const [identityAbove, observeIdentity] = useAboveViewport(true)
  const { toggle, canToggle, rowSelection } = selection
  const added = !!rowSelection[row.address]
  const disabled = !canToggle(row.address)
  return (
    <>
      {chartFirst && children}
      <TraderEvidence board={board} row={row} observeIdentity={observeIdentity} />
      {columns && <ColumnEvidence columns={columns} subjects={[{ board, row }]} />}
      <p className="text-caption text-muted-foreground">{board.definitions[board.sort].meaning}</p>
      <p className="my-2 flex gap-2 items-start text-caption text-muted-foreground">
        <Info aria-hidden className="size-4 shrink-0 mt-0.5" />
        Rank reflects {metrics[board.sort]}. It does not measure copy suitability.
      </p>
      {tryBuy && (
        <Button
          id={"try-" + row.address}
          aria-label="Try in Builder"
          aria-describedby={"target-" + row.address}
          className="w-full flex-wrap gap-y-0"
          onClick={tryBuy}
        >
          Try in Builder <ArrowUpRight aria-hidden />
          <span
            id={"target-" + row.address}
            className={identityAbove ? "text-caption min-w-0" : "sr-only"}
          >
            <bdi>{nameOf(row)}</bdi> ·{" "}
            <bdi>{walletSet(board.rows.map((r) => r.address)).short(row.address)}</bdi>
          </span>
        </Button>
      )}
      <Button
        className="mt-1 w-full"
        variant={tryBuy || added ? "outline" : "default"}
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
      <Profile
        key={research.scope.family + row.address}
        inspector
        reviewTarget={reviewTarget}
        returnAnchor={!!tryBuy || !!reviewTarget}
        research={research}
        zone={zone}
        address={row.address}
      />
      {!chartFirst && children}
    </>
  )
}

export function EvidenceSheet({ board, zone }: { board: Board | undefined; zone: string }) {
  return (
    <Sheet>
      <SheetTrigger
        disabled={!board}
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
      {board && (
        <SheetContent className="w-full max-w-[30rem]" side="right">
          <SheetHeader>
            <SheetTitle>How rankings work</SheetTitle>
            <SheetDescription>{rankingLabel(board)}</SheetDescription>
          </SheetHeader>
          <div className="text-sm text-muted-foreground leading-relaxed wrap-anywhere [&>h3]:mt-5 [&>h3]:mb-1">
            <Alert tone="info">
              <Info aria-hidden="true" size={18} />
              Rank measures reported performance or activity. It cannot tell you whether copying a
              trader fits your budget.
            </Alert>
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
      )}
    </Sheet>
  )
}

export function Comparison({
  columns,
  expansion,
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
  expansion: ReactNode
  columns?: Columns
}) {
  const { picks, toggle } = selection
  const wallets = walletSet(picks.map((p) => p.row.address))
  const clocks = new Set(
    picks.map((p) => [instant(p.board.observed_at), instant(p.board.provider_at)].join("/"))
  )
  const sorts = new Set(picks.map((p) => p.board.sort))
  const first = picks[0]?.board ?? board
  const shared =
    clocks.size <= 1 &&
    sorts.size <= 1 &&
    picks.every((p) => p.board.stale === first.stale && p.board.source === first.source)
  const scale: Measures = {}
  if (picks.length > 1 && shared && !first.stale && !board.stale) {
    for (const key of metricOptions(first.family)) {
      const amounts = picks.map(({ row }) => chartAmount(row[key]))
      if (amounts.every((v): v is number => v !== null && v >= 0)) {
        const max = Math.max(...amounts)
        if (max > 0 && amounts.filter((v) => v === max).length === 1) scale[key] = max
      }
    }
  }
  function provenance(source: Board) {
    return (
      <p className="text-caption leading-tight text-muted-foreground wrap-anywhere">
        {source.stale && "Stale · "}
        {source.source}{" "}
        <time className="inline-block" dateTime={source.observed_at}>
          {observationTime(source.observed_at, zone, true)}
        </time>
        {!shared && " · Rank by " + metrics[source.sort]}
        {clocks.size > 1 && " · " + providerTime(source.provider_at, zone)}
      </p>
    )
  }
  function remove(index: number) {
    const peer = picks[index + 1] ?? picks[index - 1]
    toggle(picks[index].row.address)
    document.getElementById(peer ? "choice-" + peer.row.address : "comparison-title")?.focus()
  }
  const follow = !!columns && picks.some((p) => p.board.discovery) && picks.length === 2
  const budget =
    board.family === "predictions" ? (
      <div className="flex flex-col items-center gap-1 @min-[40rem]:flex-row-reverse @min-[40rem]:justify-between @min-[54rem]:border-t @min-[54rem]:pt-3">
        <Button id="comparison-budget" className="w-full @min-[40rem]:w-auto" onClick={build}>
          Check budget in Builder
        </Button>
        <span className="text-caption text-muted-foreground">Sizing only. No order is placed.</span>
      </div>
    ) : (
      <p>Budget checks and drafts are available for Predictions only.</p>
    )
  return (
    <>
      <SheetHeader className="gap-0.5 @min-[54rem]:gap-1">
        <div className="flex items-center gap-2 flex-wrap">
          <SheetTitle
            id="comparison-title"
            tabIndex={-1}
            className="flex gap-2 flex-wrap items-center @min-[54rem]:text-3xl"
          >
            Compare traders{" "}
            <Badge>
              {picks.length} of {comparisonLimit}
            </Badge>
          </SheetTitle>
          {expansion}
        </div>
        <SheetDescription className="text-caption leading-tight">
          {rankingLabel(first, sorts.size <= 1)}{" "}
          <span className="inline-block">Picks stay in this tab.</span>
        </SheetDescription>
        {shared && provenance(first)}
        {selection.earlierSample && (
          <p className="text-caption text-warning">
            Earlier sample · Picks keep their original evidence. Remove and reselect to use the
            current sample. An expired sample cannot verify a new standing.
          </p>
        )}
        {selection.earlier && (
          <p className="text-caption text-warning">
            Earlier snapshot · Picks keep their original rankings. The board was observed at{" "}
            {observationTime(board.observed_at, zone, true)}. Remove and reselect to compare current
            values.
          </p>
        )}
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
      {follow && (
        <FollowerCheck
          pair={columns.pair}
          key={picks.map((p) => p.row.address).join("/")}
          addresses={picks.map((p) => p.row.address)}
          action={budget}
        />
      )}
      {!picks.length ? (
        <p>Use the checkboxes next to traders to compare them here.</p>
      ) : (
        <>
          <ItemGroup
            className="grid gap-0 border-y divide-y @min-[54rem]:grid-flow-col @min-[54rem]:auto-cols-fr @min-[54rem]:divide-y-0 @min-[54rem]:divide-x @min-[54rem]:border"
            aria-label="Selected traders"
          >
            {picks.map(({ row, board: source }, i) => (
              <Item
                key={row.address}
                id={"choice-" + row.address}
                tabIndex={-1}
                aria-label={wallets.name(row)}
                className="py-0.5 @min-[54rem]:p-4"
              >
                <ItemContent className="gap-0">
                  {!shared && provenance(source)}
                  <TraderEvidence
                    wallets={wallets}
                    board={source}
                    row={row}
                    scale={scale}
                    action={
                      <ItemActions>
                        <Button
                          size="icon"
                          variant="ghost"
                          aria-label={"Remove " + wallets.name(row)}
                          onClick={() => remove(i)}
                        >
                          <X />
                        </Button>
                      </ItemActions>
                    }
                  />
                  <Profile compact research={research} zone={zone} address={row.address} />
                </ItemContent>
              </Item>
            ))}
          </ItemGroup>
          {Object.keys(scale).length > 0 && (
            <p className="text-caption text-muted-foreground @max-[22rem]:hidden">
              Each measure scaled to the largest shown
            </p>
          )}
          <div className="text-caption leading-tight">
            <strong>Rank alone cannot establish copy suitability.</strong>
            <p className="text-muted-foreground">
              {[...sorts].map((sort) => first.definitions[sort].meaning).join(" ")}
            </p>
          </div>
          {columns && <ColumnEvidence columns={columns} subjects={picks} />}
          {!follow && budget}
        </>
      )}
      <span role="status" className="sr-only">
        {picks.length} of {comparisonLimit} traders selected
      </span>
    </>
  )
}
