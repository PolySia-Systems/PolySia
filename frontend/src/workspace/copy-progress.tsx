import { NativeStages } from "@/components/native-stages"
import { hasEntryWindow, reviewRules, type Draft } from "@/domain/strategy"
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

type Comparison = { draft?: Draft | null }
function EntryFit({ draft, sample }: Comparison & { sample: NonNullable<AccountWork["recent"]> }) {
  if (draft === undefined) return null
  if (!draft) return <p>Correct the entry rules to compare timing.</p>
  if (sample.side !== "BUY") return <p>The last receipt was a sale. Buy timing is unverified.</p>
  const { rules } = draft
  const limit =
    rules?.age_seconds === undefined
      ? reviewRules[draft.policy].max_delay_ms
      : rules.age_seconds * 1000
  const bound = sample.admission_ms
  const exceeded = (bound ?? sample.observation_ms ?? 0) > limit
  return (
    <p role="status">
      Draft maximum age {limit} ms.{" "}
      {exceeded
        ? "Timing conflict. This buy would miss the reviewed age check."
        : bound === null
          ? "Admission age is unverified."
          : "This buy fit the age limit at admission."}{" "}
      {hasEntryWindow(rules) &&
        "Age alone cannot verify the selected entry window. Check historical timing on the saved draft against the market schedule. "}
      Price, size and fees require a fresh review.
    </p>
  )
}

export function CopyProgress({
  work,
  summary = false,
  draft,
}: { work: AccountWork; summary?: boolean } & Comparison) {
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
      {!summary && <CopyTiming work={work} draft={draft} />}
    </div>
  )
}

export function CopyTiming({ work, draft }: { work: AccountWork } & Comparison) {
  const sample = work.recent
  return (
    <div className="grid gap-1 tabular-nums wrap-anywhere">
      {sample ? (
        <Collapsible>
          <CollapsibleTrigger>
            Native handoff to acceptance · Median {sample.median_us} µs · {sample.count}{" "}
            {sample.prior_dispatches === null ? "unpooled" : "comparable"}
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
              price limit, quote, depth, fee rate and recent dispatch count with measured
              acceptance. Skips and lost replies have no sample.
            </p>
            <p>
              Latest intent <bdi>{sample.intent}</bdi> · Leader to observation{" "}
              {sample.observation_ms === null ? "unverified" : sample.observation_ms + " ms"}.
              Latest upper bound from source to admission{" "}
              {sample.admission_ms === null ? "unverified" : sample.admission_ms + " ms"}. Physical
              outbound time is unverified.
            </p>
            <p>
              Leader <bdi>{sample.leader}</bdi> ·{" "}
              {sample.prior_dispatches === null
                ? "Dispatch load unverified. Only the latest observation is shown."
                : sample.prior_dispatches +
                  " prior dispatches in the preceding second for this wallet generation."}
            </p>
            <EntryFit draft={draft} sample={sample} />
            <NativeStages timing={sample} />
          </CollapsibleContent>
        </Collapsible>
      ) : (
        <p>No comparable acceptance sample in the recent journal.</p>
      )}
    </div>
  )
}

export function TraderTiming({ leader, draft }: { leader: string } & Comparison) {
  const session = useSession()
  if (!session.active) return null
  return (
    <Collapsible key={leader}>
      <CollapsibleTrigger>Check copy timing for this trader</CollapsibleTrigger>
      <CollapsibleContent>
        <CopyBreakdown leader={leader} draft={draft} />
      </CollapsibleContent>
    </Collapsible>
  )
}

export function CopyBreakdown({ leader, draft }: { leader?: string } & Comparison) {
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
                <CopyProgress work={row} draft={draft} />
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
