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
import { WalletAddress, Identity } from "@/components/identity"
import { Money } from "@/components/rankings"
import {
  amount,
  metrics,
  nameOf,
  markets,
  periods,
  observationTime,
  type Board,
  type Trader,
} from "@/research"

export function TraderDetails({
  board,
  row,
  selected,
  toggle,
  children,
}: {
  board: Board
  row: Trader
  selected: string[]
  toggle: (address: string) => void
  children?: React.ReactNode
}) {
  const added = selected.includes(row.address)
  return (
    <>
      <div className="trader-heading">
        <Identity row={row} />
        <span className="rank">Rank {row.rank ?? "unknown"}</span>
      </div>
      <WalletAddress key={row.address} address={row.address} />
      <dl className="values">
        <div>
          <dt>PnL · {board.definitions.pnl.unit}</dt>
          <dd>
            <Money value={row.pnl} />
          </dd>
        </div>
        {board.family !== "combos" && (
          <div>
            <dt>Volume · {board.definitions.volume.unit}</dt>
            <dd>{amount(row.volume)}</dd>
          </div>
        )}
      </dl>
      {children}
      <p className="note">{board.definitions.pnl.meaning}</p>
      <Button
        className="compare-action"
        variant={added ? "outline" : "default"}
        disabled={!added && selected.length === 3}
        onClick={() => toggle(row.address)}
      >
        {added ? <Check data-icon="inline-start" /> : <Plus data-icon="inline-start" />}
        {added
          ? "Remove from comparison"
          : selected.length === 3
            ? "Three traders selected"
            : "Add to comparison"}
      </Button>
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
            className="evidence-link"
            title="How rankings work"
            aria-label="How rankings work"
          />
        }
      >
        <CircleHelp data-icon="inline-start" />
        <span>How rankings work</span>
        <ArrowUpRight data-icon="inline-end" />
      </SheetTrigger>
      <SheetContent>
        <SheetHeader>
          <SheetTitle>How rankings work</SheetTitle>
          <SheetDescription>
            {markets[board.family]} · {periods[board.period]} · Ranked by {metrics[board.sort]}
          </SheetDescription>
        </SheetHeader>
        <div className="explanation">
          <p className="callout">
            <Info aria-hidden="true" size={18} />
            Rank measures reported performance or activity. It cannot tell you whether copying a
            trader fits your budget.
          </p>
          <h3>Profit and loss ({board.definitions.pnl.unit})</h3>
          <p>{board.definitions.pnl.meaning}</p>
          <h3>Volume</h3>
          <p>{board.definitions.volume.meaning}</p>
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
  rows,
  toggle,
  zone,
}: {
  board: Board
  rows: Trader[]
  toggle: (address: string) => void
  zone: string
}) {
  return (
    <>
      <SheetHeader>
        <SheetTitle>Compare traders</SheetTitle>
        <SheetDescription>
          {markets[board.family]}
          {board.family === "predictions" ? " · " + board.category : ""} · {periods[board.period]} ·
          Rank by {metrics[board.sort]}. Choose up to three wallets. Nothing is saved.
        </SheetDescription>
        <p className="caption">
          {board.source} · {board.stale ? "Stale · " : ""}
          {observationTime(board.observed_at, zone, true)}
        </p>
      </SheetHeader>
      {rows.length === 0 && (
        <p className="note">Use the checkboxes next to traders to compare them here.</p>
      )}
      {rows.map((row) => (
        <section className="comparison" key={row.address}>
          <div className="trader-heading">
            <Identity row={row} />
            <Button
              size="icon"
              variant="ghost"
              aria-label={"Remove " + nameOf(row)}
              onClick={() => toggle(row.address)}
            >
              <X />
            </Button>
          </div>
          <WalletAddress address={row.address} />
          <dl className="values">
            <div>
              <dt>Rank</dt>
              <dd>{row.rank ?? "—"}</dd>
            </div>
            <div>
              <dt>PnL · {board.definitions.pnl.unit}</dt>
              <dd>
                <Money value={row.pnl} />
              </dd>
            </div>
            {board.family !== "combos" && (
              <div>
                <dt>Volume · {board.definitions.volume.unit}</dt>
                <dd>{amount(row.volume)}</dd>
              </div>
            )}
          </dl>
        </section>
      ))}
      {rows.length > 0 && (
        <p className="note">
          {board.definitions.pnl.meaning} Ranking alone cannot establish copy suitability.
        </p>
      )}
    </>
  )
}
