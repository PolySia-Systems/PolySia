import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible"
import { Button } from "@/components/ui/button"
import {
  useCurrent,
  useOrderAttention,
  useOverviewAccounts,
  type AccountWork,
} from "@/platform/preferences/attention"
import { utc } from "@/platform/format/time"
import { useSession } from "@/platform/preferences/session"

export function CopyProgress({ work, summary = false }: { work: AccountWork; summary?: boolean }) {
  return (
    <div className="grid gap-1 text-sm tabular-nums wrap-anywhere">
      <p>
        <strong>
          {work.mode === "live" ? "Live" : "Isolated"} · {work.status}
        </strong>
        {work.status === "current" && work.strategies !== null && work.leaders !== null && (
          <>
            {" "}
            · {work.strategies} {work.strategies === 1 ? "strategy" : "strategies"} · {work.leaders}{" "}
            distinct {work.leaders === 1 ? "leader" : "leaders"}
          </>
        )}
        {work.through_ms !== null && <> · Last complete scan {utc(work.through_ms)}</>}
        {work.last_signal_ms !== null && <> · Last signal {utc(work.last_signal_ms)}</>}
      </p>
      {work.status === "gap" || work.status === "interrupted" ? (
        <p role="alert">Leader coverage interrupted. Activity during the gap is unknown.</p>
      ) : work.status === "paused" ? (
        <p>Entries paused. Check exit authority separately.</p>
      ) : null}
      {!summary && <CopyTiming work={work} />}
    </div>
  )
}

export function CopyTiming({ work }: { work: AccountWork }) {
  const sample = work.recent
  return (
    <div className="grid gap-1 tabular-nums wrap-anywhere">
      {sample ? (
        <Collapsible>
          <CollapsibleTrigger>
            Native handoff to acceptance · Median {sample.median_us} µs · {sample.count} comparable
            {sample.p95_us !== null ? " · p95 " + sample.p95_us + " µs" : " · p95 needs 20 samples"}
          </CollapsibleTrigger>
          <CollapsibleContent>
            <p>
              Receipt window {utc(sample.first)} to {utc(sample.latest)} · Latest {sample.side} on
              asset {sample.asset}.
            </p>
            <p>
              Last 256 journal events across the installation. Only completed native reports for the
              same permission, leader, strategy, route, release, side, asset, signed amount, size,
              price limit, quote and depth with measured acceptance. Skips and lost replies have no
              sample.
            </p>
            <p>
              Latest intent <bdi>{sample.intent}</bdi> · Leader to observation{" "}
              {sample.observation_ms === null ? "unverified" : sample.observation_ms + " ms"}.
              Review timing and price in the account. Transport time alone is unknown.
            </p>
            <p>
              Latest receipt · Leader <bdi>{sample.leader}</bdi>. Local checks {sample.checks_us}{" "}
              µs. From native handoff to acceptance {sample.accepted_us} µs and to terminal callback{" "}
              {sample.terminal_us} µs.
              {sample.fill_callbacks && (
                <>
                  {" "}
                  First fill callback {sample.fill_callbacks.first_us} µs · Last fill callback{" "}
                  {sample.fill_callbacks.last_us} µs.
                </>
              )}{" "}
              Callback times overlap and start at handoff. Physical outbound time is unverified.
            </p>
          </CollapsibleContent>
        </Collapsible>
      ) : (
        <p>No comparable acceptance sample in the recent journal.</p>
      )}
    </div>
  )
}

export function TraderTiming({ leader }: { leader: string }) {
  const session = useSession()
  if (!session.active) return null
  return (
    <Collapsible key={leader}>
      <CollapsibleTrigger>Check copy timing for this trader</CollapsibleTrigger>
      <CollapsibleContent>
        <CopyBreakdown leader={leader} />
      </CollapsibleContent>
    </Collapsible>
  )
}

export function CopyBreakdown({ leader }: { leader?: string }) {
  const attention = useOrderAttention()
  const { scope } = useOverviewAccounts(null)
  const firstExpiry = Math.min(
    ...(scope?.accounts.filter((row) => row.status === "readable").map((row) => row.deadline) ?? [])
  )
  const current = useCurrent(attention.data && Math.min(attention.data.validUntil, firstExpiry))
  const data =
    current && !attention.error && !attention.isPaused ? attention.data?.snapshot : undefined
  const rows = data?.work?.filter(
    (w) =>
      (!leader || w.recent?.leader.toLowerCase() === leader.toLowerCase()) &&
      scope?.accounts.some(
        (row) =>
          row.wallet === w.wallet &&
          row.operation === w.operation &&
          row.revision === w.revision &&
          !row.paused &&
          row.status === "readable"
      )
  )
  return (
    <div className="grid gap-2">
      {data && scope ? (
        <>
          <p>
            Account observations as of {utc(data.observed)}. The installation send control still
            applies.
          </p>
          {rows?.length ? (
            rows.map((row) => (
              <div key={row.wallet}>
                <p>
                  Trading wallet <bdi>{row.wallet}</bdi>
                </p>
                <CopyProgress work={row} />
              </div>
            ))
          ) : (
            <p>
              {leader
                ? "No matching sample in the latest comparable group for each wallet. Earlier copies may be outside this window."
                : "No current copy evidence for these connections."}
            </p>
          )}
        </>
      ) : (
        <p>Copy evidence unavailable or expired. Check account access.</p>
      )}
      <Button
        variant="outline"
        disabled={attention.isFetching}
        onClick={() => void attention.refetch()}
      >
        Refresh copy evidence
      </Button>
    </div>
  )
}
