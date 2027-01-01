import { ReadingValue } from "@/financial/reading"
import { fields, observeRows, visible, type FieldId } from "../model/columns"
import { chartAmount } from "@/financial/decimal"
import { Badge } from "@/components/ui/badge"
import { Alert } from "@/components/ui/alert"
import { ItemGroup, Item, ItemContent, ItemActions } from "@/components/ui/item"
import { Difference, ReplayWindow, type Measures, type comparisonView } from "./comparison-summary"
import type { Standing } from "../state/use-standing"
import { Profile } from "./standing"
import { evidenceSource } from "../model/markets"
import { FollowerCheck } from "./follower"
import { nameOf, walletSet, type WalletSet } from "@/domain/wallet"
import { comparisonLimit, type Selection } from "../state/comparison"
import { observationTime, providerTime } from "@/platform/format/time"
import { ArrowUpRight, CircleHelp, Info, Plus, Check, X } from "lucide-react"
import { ChoiceMenu } from "@/components/controls"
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
  rankedMetrics,
  type Board,
  type Trader,
} from "@/features/discovery/model/markets"

// Keep contextual actions identifiable when their original heading leaves the screen.
export function useAboveViewport(requireWhole = false) {
  const [above, setAbove] = useState(false)
  const observe = useCallback(
    (node: HTMLElement | null) => {
      if (!node) return
      const top = document.getElementById("masthead")?.getBoundingClientRect().height ?? 0
      const observer = new IntersectionObserver(
        ([entry]) => {
          setAbove(
            requireWhole
              ? entry.boundingClientRect.top < top
              : !entry.isIntersecting && entry.boundingClientRect.bottom <= top
          )
        },
        { threshold: requireWhole ? [0, 1] : 0, rootMargin: "-" + top + "px 0px 0px" }
      )
      observer.observe(node)
      return () => observer.disconnect()
    },
    [requireWhole]
  )
  return [above, observe] as const
}

function TraderEvidence({
  board,
  row,
  action,
  wallets,
  scale,
  columns,
  observeIdentity,
  source,
  metric,
  summarized,
}: {
  summarized?: boolean
  source?: ReactNode
  metric?: FieldId
  observeIdentity?: React.Ref<HTMLDivElement>
  board: Board
  row: Trader
  action?: ReactNode
  wallets?: WalletSet
  scale?: Measures
  columns?: Columns
}) {
  const buyer = board.discovery?.buyers.find((b) => b.address === row.address)
  const read = observeRows(board, columns?.results)
  const measures = columns && visible(columns.applied).filter((id) => id !== "wallet")
  // Only surface the metric from this table's current layout. A missing value
  // has its own explanation and must never silently become another metric.
  const selected = metric && metric !== "wallet" && measures?.includes(metric) ? metric : undefined
  const highlights =
    (buyer || selected) &&
    measures &&
    (selected ? [selected] : measures)
      .map((id) => ({ id, reading: read(row, id) }))
      .filter(({ reading }) => selected || reading.value !== undefined)
      .slice(0, 2)
  return (
    <>
      <div
        ref={observeIdentity}
        className="flex items-center min-h-target gap-2 [&>span:first-child]:me-auto"
      >
        <Identity row={row} compact={summarized} wallets={wallets} />
        <Badge data-rank={row.rank}>
          {buyer ? "Event buyer" : <>Rank {row.rank ?? "unknown"}</>}
        </Badge>
        {action}
      </div>
      {!summarized && (
        <WalletAddress compact wallets={wallets} key={row.address} address={row.address} />
      )}
      {source}
      {buyer && (
        <div className="text-caption mt-1 wrap-anywhere">
          <strong>Outside both sampled lists. Rank unchecked.</strong>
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
      {summarized ? null : highlights ? (
        highlights.length > 0 ? (
          <dl
            className={
              "mt-2 mb-1 grid gap-3 border-y py-3 " +
              (selected ? "" : "grid-cols-2 @max-[18rem]:grid-cols-1")
            }
          >
            {highlights.map(({ id, reading }) => (
              <div key={id} className="min-w-0">
                <dt className="text-xs text-muted-foreground">{fields[id][0]}</dt>
                <dd
                  className={
                    selected
                      ? "mt-1 text-xl tracking-tight tabular-nums"
                      : "mt-1 text-base tabular-nums"
                  }
                >
                  {selected && reading.value === undefined && !reading.series ? (
                    <strong className="text-base">Unavailable</strong>
                  ) : (
                    <ReadingValue id={id} result={reading} />
                  )}
                  {selected && (
                    <p className="mt-1 text-caption tracking-normal text-muted-foreground wrap-anywhere">
                      {reading.detail}
                    </p>
                  )}
                </dd>
              </div>
            ))}
          </dl>
        ) : (
          <p className="text-caption text-muted-foreground">
            No verified values in this view. Inspect the research measures for missing inputs.
          </p>
        )
      ) : (
        <dl
          className={
            action
              ? "grid gap-x-3 grid-cols-2 @max-[18rem]:grid-cols-1 @min-[54rem]:grid-cols-1 @min-[54rem]:divide-y"
              : "grid gap-2 my-2 border-y py-2.5 text-foreground"
          }
        >
          {rankedMetrics(board).map((metric) => {
            const leading = !action && metric === board.sort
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
                      : "flex items-baseline gap-1 flex-wrap justify-between min-w-0"
                }
              >
                <dt className="text-caption text-muted-foreground">
                  {metrics[metric]} · {board.definitions[metric].unit}
                </dt>
                <dd
                  className={
                    leading
                      ? "font-semibold tabular-nums text-2xl tracking-tight wrap-anywhere"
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
      )}
    </>
  )
}

import type { Columns } from "../state/use-columns"
import { ColumnEvidence } from "./columns"

export function TraderDetails({
  timing,
  columns,
  board,
  row,
  selection,
  research,
  zone,
  tryBuy,
  findInBuyers,
  reviewTarget,
  chartFirst,
  metric,
  source,
  onPanelPick,
  children,
}: {
  board: Board
  row: Trader
  selection: Selection
  research: Standing
  zone: string
  tryBuy?: () => void
  findInBuyers?: () => void
  reviewTarget?: boolean
  timing?: ReactNode
  chartFirst?: boolean
  metric?: FieldId
  source?: ReactNode
  onPanelPick?: (trigger: HTMLButtonElement) => void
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
      <div>
        <TraderEvidence
          columns={columns}
          board={board}
          row={row}
          observeIdentity={observeIdentity}
          metric={metric}
          source={source}
        />
      </div>
      {timing}
      {!columns && (
        <p className="text-caption text-muted-foreground">
          {board.definitions[board.sort].meaning}
        </p>
      )}
      <p className="my-2 flex gap-2 items-start text-caption text-muted-foreground">
        <Info aria-hidden className="size-4 shrink-0 mt-0.5" />
        {columns ? (
          "Activity and simulated copy results cannot establish future performance."
        ) : (
          <>
            Rank reflects {metrics[board.sort]}
            {board.sort === "pnl" && ` (${metricNames.pnl.toLowerCase()})`}. It does not measure
            copy suitability.
          </>
        )}
      </p>
      {/* Changing the pick label must never put Builder under the same pointer. */}
      <div className={tryBuy ? "grid gap-1.5 @min-[19rem]:grid-cols-[2fr_3fr]" : "grid"}>
        {tryBuy && (
          <Button
            id={"try-" + row.address}
            aria-label="Copy in Builder"
            aria-describedby={"target-" + row.address}
            className="flex-wrap gap-y-0 gap-x-1 px-1.5"
            onClick={tryBuy}
          >
            Copy in Builder <ArrowUpRight aria-hidden className="@max-[22rem]:hidden" />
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
          className="px-1.5 gap-x-1"
          variant={tryBuy || added ? "outline" : "default"}
          disabled={disabled}
          onClick={(event) => {
            if (!added && selection.rows.length > 0) onPanelPick?.(event.currentTarget)
            toggle(row.address)
          }}
        >
          {!disabled &&
            (added ? (
              <Check aria-hidden className="@max-[22rem]:hidden" />
            ) : (
              <Plus aria-hidden className="@max-[22rem]:hidden" />
            ))}
          {selection.toggleLabel(row.address)}
        </Button>
      </div>
      {columns && <ColumnEvidence columns={columns} subjects={[{ board, row }]} />}
      {findInBuyers && (
        <div className="mt-2 border-b pb-2">
          <Button
            variant="plain"
            size="plain"
            className="text-primary text-caption gap-1.5"
            onClick={findInBuyers}
          >
            Find in buyer research <ArrowUpRight aria-hidden />
          </Button>
          <p className="text-xs text-muted-foreground">
            Check activity, PnL history and simulated copy results when available.
          </p>
        </div>
      )}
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
  const sample = board?.discovery
  const heading = sample ? "How to read this sample" : "How rankings work"
  return (
    <Sheet>
      <SheetTrigger
        disabled={!board}
        render={
          <Button
            variant="ghost"
            size={sample ? "default" : "icon"}
            className={
              sample
                ? "min-w-target px-1 text-xs text-muted-foreground gap-1.5"
                : "text-muted-foreground"
            }
            title={heading}
            aria-label={sample ? "Data notes · " + heading : heading}
          />
        }
      >
        {sample ? (
          <>
            <Info aria-hidden />
            <span aria-hidden className="@max-[59rem]:hidden">
              Data notes
            </span>
          </>
        ) : (
          <CircleHelp data-icon="inline-start" />
        )}
      </SheetTrigger>
      {board && (
        <SheetContent className="w-full max-w-[30rem]" side="right">
          <SheetHeader>
            <SheetTitle>{heading}</SheetTitle>
            <SheetDescription>
              {sample ? "Predictions · Buyer research" : rankingLabel(board)}
            </SheetDescription>
          </SheetHeader>
          <div className="text-sm text-muted-foreground leading-relaxed wrap-anywhere [&>h3]:mt-5 [&>h3]:mb-1">
            <Alert tone="info">
              <Info aria-hidden="true" size={18} />
              Rank measures reported performance or activity. It cannot tell you whether copying a
              trader fits your budget.
            </Alert>
            {sample ? (
              <>
                <h3>Trader and copy results</h3>
                <p>
                  Lifetime is the trader’s realized result in USDC. Copy PnL shows a simulation in
                  USD. The selected period applies to recorded Copy PnL in Overview and All 17. Full
                  replay covers the entire recorded interval. Daily bars show the last 14 completed
                  UTC days, so their sum can differ from the total.
                </p>
                <h3>Recent markets</h3>
                <p>
                  Columns marked “Rec.” use up to 20 markets, ordered by the most recent first buys.
                  If they cover every market in the simulation, the recent and full results can
                  match.
                </p>
                <h3>Coverage</h3>
                <p>
                  Priority compares traders within a matched peer group. In Overview, the numbers
                  beside names show priority order on this page. Ties share a place. They appear
                  only when the unfiltered page is sorted by highest priority. A dash means the
                  reading is unavailable.
                </p>
                <h3>Sample observed</h3>
                <p>
                  {board.source} · {observationTime(sample.basis.observed_at, zone, true)}
                </p>
                <p>
                  {sample.basis.participants} observed participants. Filters apply to this page.
                </p>
                <h3>All-time ranking</h3>
              </>
            ) : (
              metricOptions(board.family).map((key) => (
                <section className="mt-5" key={key}>
                  <h3 className="mb-1">
                    {metricNames[key]} ({board.definitions[key].unit})
                  </h3>
                  <p>{board.definitions[key].meaning}</p>
                </section>
              ))
            )}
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

function ComparePicker({ selection, displayed }: { selection: Selection; displayed: Trader[] }) {
  const available = displayed.filter(
    (row) => !selection.rowSelection[row.address] && selection.canToggle(row.address)
  )
  const wallets = walletSet(displayed.map((row) => row.address))
  const add = (...rows: Trader[]) => {
    for (const row of rows) selection.toggle(row.address)
    document.getElementById("comparison-title")?.focus()
  }
  if (selection.picks.length) {
    if (!available.length || selection.picks.length > 1) return null
    return (
      <ChoiceMenu<string>
        label="Add another trader"
        placeholder="Add another trader…"
        className="w-full"
        icon={<Plus />}
        value=""
        options={Object.fromEntries(
          available.map((row) => [row.address, nameOf(row) + " · " + wallets.short(row.address)])
        )}
        onChange={(address) => {
          const row = available.find((r) => r.address === address)
          if (row) add(row)
        }}
      />
    )
  }
  return (
    <div className="grid gap-3">
      {available.length > 1 ? (
        <Button onClick={() => add(available[0], available[1])}>Compare first two</Button>
      ) : (
        <p className="text-sm text-muted-foreground">
          Show at least two traders by widening your search or filters.
        </p>
      )}
      {available.length > 0 && (
        <div>
          <p className="text-caption text-muted-foreground mb-2">
            Choose from this page in the current order
          </p>
          <ItemGroup
            role="group"
            aria-label="Available traders"
            className="divide-y border-y gap-0"
          >
            {available.map((row) => (
              <Button
                key={row.address}
                variant="ghost"
                className="h-auto min-h-target px-2 py-2 w-full min-w-0 justify-between"
                onClick={() => add(row)}
              >
                <Identity row={row} wallets={wallets} compact />
                <Plus aria-hidden />
              </Button>
            ))}
          </ItemGroup>
        </div>
      )}
    </div>
  )
}

// Keep the full addresses and the same two measures aligned above matched
// replays. The standing controls below stay bound to each original snapshot.
function ReplaySubjects({
  summary,
  columns,
}: {
  summary: ReturnType<typeof comparisonView>
  columns: Columns
}) {
  const measures = visible(columns.applied)
    .filter((key) => key !== "wallet")
    .slice(0, 2)
  return (
    <div className="grid gap-3 @min-[40rem]:grid-flow-col @min-[40rem]:auto-cols-fr border-t pt-2">
      {summary.picks.map(({ row, board }) => {
        const read = observeRows(board, columns.results)
        return (
          <div key={row.address} className="min-w-0">
            <div className="flex items-center flex-wrap gap-2 justify-between">
              <Identity compact nameOnly showMark row={row} />
              <dl className="flex flex-wrap gap-x-4 gap-y-1">
                {measures.map((key) => (
                  <div key={key} className="min-w-0 @min-[40rem]:text-end">
                    <dt className="text-xs text-muted-foreground">{fields[key][0]}</dt>
                    <dd className="text-sm font-semibold">
                      <ReadingValue id={key} result={read(row, key)} />
                    </dd>
                  </div>
                ))}
              </dl>
            </div>
            <WalletAddress compact address={row.address} wallets={summary.wallets} />
          </div>
        )
      })}
    </div>
  )
}

export function Comparison({
  displayed,
  summary,
  columns,
  expansion,
  saveAction,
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
  displayed: Trader[]
  summary: ReturnType<typeof comparisonView>
  expansion: ReactNode
  saveAction: ReactNode
  columns?: Columns
}) {
  const { picks, toggle } = selection
  const { wallets, clocks, sorts, first, shared, scale } = summary
  function provenance(item: Selection["picks"][number]) {
    const source = evidenceSource(item.board, item.row.address)
    return (
      <p className="text-caption leading-tight text-muted-foreground wrap-anywhere">
        {source.stale && "Stale · "}
        {source.source}{" "}
        <time className="inline-block" dateTime={source.observed_at}>
          {observationTime(source.observed_at, zone, true)}
        </time>
        {!shared && !source.discovery && " · Rank by " + metrics[source.sort]}
        {clocks.size > 1 && !source.discovery && " · " + providerTime(source.provider_at, zone)}
      </p>
    )
  }
  function remove(index: number) {
    const peer = picks[index + 1] ?? picks[index - 1]
    toggle(picks[index].row.address)
    document.getElementById(peer ? "choice-" + peer.row.address : "comparison-title")?.focus()
  }
  const follow = !!columns && picks.some((p) => p.board.discovery) && picks.length === 2
  // The validity of a replay depends on the selected receipts, independent of the visible table preset.
  const recorded = columns && summary.days
  const summarized = !!recorded && !columns?.pair.dates
  const budget =
    board.family === "predictions" ? (
      <div className="flex flex-col items-center gap-1 @min-[40rem]:flex-row-reverse @min-[40rem]:justify-between @min-[54rem]:border-t @min-[54rem]:pt-2">
        <div className="flex items-center flex-wrap gap-2 w-full @min-[40rem]:w-auto">
          <Button id="comparison-budget" className="flex-1 @min-[40rem]:flex-none" onClick={build}>
            Check budget in Builder
          </Button>
          {saveAction}
        </div>
        <span className="text-caption text-muted-foreground">Sizing only. No order is placed.</span>
      </div>
    ) : (
      <div className="flex flex-wrap gap-2 items-center justify-between">
        <p>Budget checks and drafts are available for Predictions only.</p>
        {saveAction}
      </div>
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
          {first.discovery ? "Predictions · Buyer sample" : rankingLabel(first, sorts.size <= 1)}{" "}
          <span className="inline-block text-muted-foreground">· Picks stay in this tab.</span>
        </SheetDescription>
        {shared && picks.length > 0 && provenance(picks[0])}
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
      {summarized && columns && <ReplaySubjects columns={columns} summary={summary} />}
      {columns && picks.length > 1 && <ColumnEvidence columns={columns} subjects={picks} />}
      {recorded ? (
        <ReplayWindow
          results={columns.results}
          summary={summary}
          key={picks.map((p) => p.row.address).join("/")}
        />
      ) : (
        (picks.length === 2 || !summary.gap) && <Difference summary={summary} />
      )}
      {follow && board.discovery && (
        <FollowerCheck
          issuedMs={board.discovery.issuedMs}
          pair={columns.pair}
          key={picks.map((p) => p.row.address).join("/")}
          addresses={picks.map((p) => p.row.address)}
          action={budget}
        />
      )}
      {picks.length < 2 && <ComparePicker selection={selection} displayed={displayed} />}
      {picks.length > 0 && (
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
                aria-label={summary.label(row)}
                className="py-0.5 @min-[54rem]:p-4"
              >
                <ItemContent className="gap-0">
                  {!shared && provenance(picks[i])}
                  <TraderEvidence
                    columns={columns}
                    wallets={wallets}
                    summarized={summarized}
                    board={source}
                    row={row}
                    scale={scale}
                    action={
                      <ItemActions>
                        <Button
                          size="icon"
                          variant="ghost"
                          aria-label={"Remove " + summary.label(row)}
                          onClick={() => remove(i)}
                        >
                          <X />
                        </Button>
                      </ItemActions>
                    }
                  />
                  <Profile
                    compact
                    research={research.forSample(source.discovery)}
                    zone={zone}
                    address={row.address}
                  />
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
            <strong>
              {columns
                ? "Review dates and terms before comparing simulated results."
                : "Rank alone cannot establish copy suitability."}
            </strong>
            <p className="text-muted-foreground">
              {columns
                ? "Public activity alone cannot establish skill."
                : [...sorts].map((sort) => first.definitions[sort].meaning).join(" ")}
            </p>
          </div>
          {columns && picks.length === 1 && <ColumnEvidence columns={columns} subjects={picks} />}
          {!follow && budget}
        </>
      )}
      <span role="status" className="sr-only">
        {picks.length} of {comparisonLimit} traders selected
      </span>
    </>
  )
}
