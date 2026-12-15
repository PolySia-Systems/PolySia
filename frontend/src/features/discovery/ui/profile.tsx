import { useState } from "react"
import { ArrowLeft, ArrowRight, ExternalLink } from "lucide-react"
import { Button } from "@/components/ui/button"

import {
  Sheet,
  SheetTrigger,
  SheetContent,
  SheetTitle,
  SheetDescription,
  SheetHeader,
} from "@/components/ui/sheet"
import { WalletAddress } from "@/financial/identity"
import { MetricValue } from "@/financial/values"
import { ReadFailure } from "@/components/controls"
import { observationTime } from "@/platform/format/time"
import { useLookup, usePanel, useRules, type Panel, type Position } from "../state/use-profile"

import type { Market } from "../model/markets"
import { markets } from "../model/scope"

export function Pages({
  paging,
  next,
}: {
  paging: ReturnType<typeof useLookup>["paging"]
  next?: string | null
}) {
  if (paging.page === 1 && !next) return null
  return (
    <div className="flex items-center flex-wrap gap-2">
      <Button
        variant="outline"
        aria-label="Previous results"
        disabled={paging.page === 1}
        onClick={paging.back}
      >
        <ArrowLeft className="rtl:-scale-x-100" />
      </Button>
      Page {paging.page}
      <Button
        variant="outline"
        aria-label="More results"
        disabled={!next || paging.cycle(next)}
        onClick={() => next && paging.more(next)}
      >
        <ArrowRight className="rtl:-scale-x-100" />
      </Button>
      {paging.cycle(next) && <p role="alert">Repeated page. Return to earlier results.</p>}
    </div>
  )
}
const panels = {
  activity: "Activity",
  positions: "Open positions",
  closed: "Closed positions",
  history: "PnL history",
  statistics: "Statistics",
}
export function WalletPanels({
  address,
  family,
  zone,
  attributed,
}: {
  address: string
  family: Market
  zone: string
  attributed: boolean
}) {
  const [panel, setPanel] = useState<Panel>()
  return (
    <Sheet>
      <SheetTrigger render={<Button variant="ghost" className="w-full" />}>
        Public profile &amp; positions
      </SheetTrigger>
      <SheetContent className="w-full max-w-[35rem]">
        <SheetHeader>
          <SheetTitle>{markets[family]} profile</SheetTitle>
          <SheetDescription>
            Each panel is an independent public observation. Check its window and coverage.
          </SheetDescription>
        </SheetHeader>
        <WalletAddress address={address} />
        {attributed ? (
          <div className="flex flex-wrap gap-x-4 text-primary [&_a]:inline-flex [&_a]:items-center [&_a]:gap-1 [&_a]:min-h-target [&_a]:underline">
            <a href={"https://polymarket.com/profile/" + address} rel="noreferrer" target="_blank">
              Polymarket profile <ExternalLink size={16} />
            </a>
            <a href={"https://polygonscan.com/address/" + address} rel="noreferrer" target="_blank">
              Polygon explorer <ExternalLink size={16} />
            </a>
          </div>
        ) : (
          <p className="text-muted-foreground">
            External links require a current verified Predictions standing for this address.
          </p>
        )}
        <div className="flex gap-2 flex-wrap">
          {(Object.keys(panels) as Panel[]).map((key) =>
            key === "statistics" && family !== "predictions" ? null : (
              <Button
                variant={panel === key ? "default" : "outline"}
                aria-pressed={key === panel}
                onClick={() => setPanel(key)}
                key={key}
              >
                {panels[key]}
              </Button>
            )
          )}
        </div>
        {panel ? (
          <PanelRows key={address + family + panel} {...{ address, family, zone, panel }} />
        ) : (
          <p>Choose the evidence to load.</p>
        )}
      </SheetContent>
    </Sheet>
  )
}
function PanelRows({
  address,
  family,
  zone,
  panel,
}: {
  address: string
  family: Market
  zone: string
  panel: Panel
}) {
  const { result, paging, when } = usePanel(address, family, panel)
  const { data, error, isFetching } = result
  const at = (d: string) => observationTime(d, zone, true)
  return (
    <>
      {isFetching && <p role="status">Loading {panels[panel]}…</p>}
      {error && <ReadFailure error={error} retry={() => result.refetch()} retained={!!data} />}
      {data && (
        <>
          <div className="grid gap-2 bg-muted rounded-lg p-4">
            <h3>
              {panels[panel]} · {data.rows.length} on this page
            </h3>
            <p>{data.coverage}</p>
            <p>
              {data.stale ? "Stale · " : ""}
              {data.source} · {at(data.observed_at)}
            </p>
            {data.reason && <p>{data.reason}</p>}
            {!data.rows.length && !data.reason && <p>No rows returned for this page.</p>}
          </div>
          {data.rows.map((row, i) => (
            <article key={i} className="border-t pt-4 grid gap-2">
              <h3>{row.label}</h3>
              <p>{[row.event_kind, row.action, row.market].filter(Boolean).join(" · ")}</p>
              <p className="text-lg font-medium">
                <MetricValue
                  kind={
                    panel === "history" ||
                    panel === "closed" ||
                    (family === "perps" && panel === "positions")
                      ? "change"
                      : "amount"
                  }
                  value={row.value}
                />{" "}
                {row.unit}
              </p>
              {row.at && <p>{at(row.at)}</p>}
              {panel === "activity" && <p className="text-muted-foreground">{when(i)}</p>}
              {row.asset_id && <code className="text-xs">Token {row.asset_id}</code>}
              {row.market_identity && row.market ? (
                <RulesLink
                  key={row.asset_id}
                  identity={row.market_identity}
                  outcome={row.market}
                  zone={zone}
                />
              ) : row.asset_id ? (
                <p>Matching market identity unavailable.</p>
              ) : null}
            </article>
          ))}
          <Pages paging={paging} next={data.next_cursor} />
          <Button variant="outline" disabled={isFetching} onClick={() => result.refetch()}>
            Refresh panel
          </Button>
        </>
      )}
    </>
  )
}
type RulesProps = { identity: Position; outcome: string; zone: string }
function RulesLink(props: RulesProps) {
  return (
    <Sheet>
      <SheetTrigger render={<Button variant="outline" />}>Inspect market rules</SheetTrigger>
      <SheetContent className="w-full max-w-[35rem]">
        <SheetHeader>
          <SheetTitle>Market rules</SheetTitle>
          <SheetDescription>Outcome and token from the selected position.</SheetDescription>
        </SheetHeader>
        <Rules {...props} />
      </SheetContent>
    </Sheet>
  )
}
function Rules({ identity, outcome, zone }: RulesProps) {
  const result = useRules(identity, outcome)
  const { data, error } = result
  return (
    <>
      <p>
        {identity.slug} · {outcome}
      </p>
      <code>Condition {identity.condition_id}</code>
      <code>Token {identity.asset_id}</code>
      {result.isFetching && <p role="status">Checking market…</p>}
      {error && <ReadFailure error={error} retry={() => result.refetch()} retained={!!data} />}
      {data && (
        <>
          <h3>{data.question ?? "Question unavailable"}</h3>
          <p>
            {data.stale ? "Stale · " : ""}
            {data.source} · {observationTime(data.observed_at, zone, true)}
          </p>
          <p>
            Scheduled end ·{" "}
            {data.scheduled_end ? observationTime(data.scheduled_end, zone, true) : "Unavailable"}
          </p>
          <p>
            Reported closure · {data.closed === null ? "Unknown" : data.closed ? "Closed" : "Open"}.
            Settlement and redeemability require separate evidence.
          </p>
          <p className="whitespace-pre-wrap">{data.rules ?? "Resolution rules unavailable."}</p>
          <a
            className="underline min-h-target"
            target="_blank"
            rel="noreferrer"
            href={data.source_url}
          >
            Official market record
          </a>
        </>
      )}
    </>
  )
}
