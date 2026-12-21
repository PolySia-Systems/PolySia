import { RulesLink } from "@/financial/market"
import { useState, lazy, Suspense } from "react"
import { ExternalLink } from "lucide-react"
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
import { ReadFailure, Segments, Pages } from "@/components/controls"
import { observationTime, utc } from "@/platform/format/time"
import { historyReading } from "../model/columns"
import { usePanel, type Panel } from "../state/use-profile"

import type { Market } from "../model/markets"
import { markets } from "../model/scope"

const HistoryChart = lazy(() => import("./history-chart"))
const publicPanels = {
  activity: "Activity",
  positions: "Open positions",
  closed: "Closed positions",
  history: "PnL history",
}
const panels = {
  ...publicPanels,
  statistics: "Statistics",
}
export function WalletPanels({
  address,
  family,
  zone,
  attributed,
  compact = false,
}: {
  compact?: boolean
  address: string
  family: Market
  zone: string
  attributed: boolean
}) {
  const [panel, setPanel] = useState<Panel>()
  return (
    <Sheet>
      <SheetTrigger render={<Button variant="ghost" className="w-full px-1 text-caption" />}>
        {compact ? "Profile & positions" : "Public profile & positions"}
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
        <Segments<Panel>
          label="Profile evidence"
          value={panel}
          options={family === "predictions" ? panels : publicPanels}
          onChange={setPanel}
        />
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
  const change = panel === "history" && data && historyReading(data)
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
          {panel === "history" && data.rows.length > 0 && (
            <Suspense fallback={<p>Loading chart…</p>}>
              {change && (
                <p className="wrap-anywhere">
                  {change.value !== undefined && <strong>Change {change.value} USDC · </strong>}
                  {change.detail} No trade attribution.
                </p>
              )}
              <HistoryChart
                key={address + data.observed_at}
                kind="Leader PnL history"
                series={[
                  {
                    name: address,
                    points: data.rows.map((row) => ({
                      date: utc(row.at!, "iso").slice(0, 10),
                      value: row.value,
                      source: row.at!,
                    })),
                  },
                ]}
              />
            </Suspense>
          )}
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
