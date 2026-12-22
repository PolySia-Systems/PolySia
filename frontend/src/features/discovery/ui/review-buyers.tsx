import { useState } from "react"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Alert } from "@/components/ui/alert"
import {
  Sheet,
  SheetContent,
  SheetHeader,
  SheetTrigger,
  SheetTitle,
  SheetDescription,
} from "@/components/ui/sheet"
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible"
import { MetricValue } from "@/financial/values"
import { WalletAddress } from "@/financial/identity"
import { observationTime } from "@/platform/format/time"
import { researchPick, type BuyerReturn, type Target } from "@/domain/target"
import { amount } from "@/domain/study"
import { type BuyerReview, useReview } from "../state/use-review"
import type { Board } from "../model/markets"

type Props = {
  board: Board
  sample: NonNullable<Board["discovery"]>
  selected: string[]
  restore?: BuyerReturn
  completed?: number
  disabled: boolean
  zone: string
  build?: (target: Target) => void
}

const conclusion = {
  insufficient: "Too little evidence",
  negative: "No gross gain",
  concentrated: "Gain depends on one event",
  recurring: "Gross gain survives removing the best event",
}

function Outcome({ track }: { track: BuyerReview["profiles"][number]["direction"] }) {
  return (
    <div className="grid gap-1">
      <strong>{conclusion[track.conclusion]}</strong>
      <p>
        {track.settled} of {track.observed} events settled · {track.positive} positive ·{" "}
        {track.ambiguous} ambiguous
      </p>
      {track.gross !== null && (
        <p>
          Gross <MetricValue kind="change" value={track.gross} /> USD · Without best{" "}
          <MetricValue kind="change" value={track.without_best} /> USD · Worst{" "}
          <MetricValue kind="change" value={track.worst} /> USD
        </p>
      )}
    </div>
  )
}

function Buyer({
  profile: p,
  later: c,
  zone,
}: {
  profile: BuyerReview["profiles"][number]
  later?: BuyerReview["checks"][number]
  zone: string
}) {
  const copy = p.copy_coverage
  const fills = copy?.participation
  return (
    <article className="border-t py-3">
      <h3>
        {p.board_rank === null && p.weekly_rank === null
          ? "Outside both samples"
          : "All-time " +
            (p.board_rank ?? "unranked") +
            " · Weekly " +
            (p.weekly_rank ?? "unranked")}
      </h3>
      <WalletAddress address={p.address} />
      <Outcome track={p.direction} />
      {p.coverage !== "observed" && (
        <p>
          Coverage limited · {p.coverage} · {p.unlinked} unlinked purchases.
        </p>
      )}
      {c && (
        <div className="border-s-2 ps-3 mt-3 grid gap-1">
          <h4>
            {
              {
                repeated: "Gain repeated",
                contradicted: "Gain did not repeat",
                unknown: "Repeatability unknown",
              }[c.result]
            }{" "}
            · Later check
          </h4>
          <Outcome track={c.later} />
          <p>
            {c.excluded} linked or earlier purchases excluded.{" "}
            {c.revisions > 0 &&
              c.revisions +
                " earlier markets revised or disputed. Revised reading · " +
                conclusion[c.updated_prior.conclusion] +
                "."}
          </p>
          <p>
            Later simulated copy ·{" "}
            {
              {
                missing: "Missing comparison",
                incompatible: "Terms differ",
                linked: "Overlapping period",
                incomplete: "Incomplete evidence",
                loss: "No net gain",
                concentrated: "Depends on one event",
                positive: "Positive after removing the best event",
              }[c.copy_status]
            }
            {c.later_net_micro !== null &&
              " · Net " +
                amount(c.later_net_micro) +
                " USD · Without best " +
                amount(c.later_after_best_micro) +
                " USD"}
            {c.later_run && <> · Run {c.later_run}</>}
          </p>
          {!!c.later_matched_events && (
            <p>
              {c.later_matched_events} independent matches · Difference from matched buyers without
              best event {amount(c.later_matched_after_best_micro)} USD
            </p>
          )}
        </div>
      )}
      <Collapsible>
        <CollapsibleTrigger>Activity, risk and simulated copy</CollapsibleTrigger>
        <CollapsibleContent className="grid gap-2 pb-2">
          <p>
            {p.buys} purchases · {p.days} UTC days · {p.markets} markets · {p.role_unknown} with
            unknown maker or taker role.
          </p>
          {p.first_at && p.latest_at && (
            <p>
              First to last buy · {observationTime(p.first_at, zone, true)} to{" "}
              {observationTime(p.latest_at, zone, true)}
            </p>
          )}
          <p>Purchases in 20¢ bands, low to high · {p.price_bands.join(" / ")}</p>
          <p>
            Trader net · {amount(p.net_trading_micro)} USD · Before rebates{" "}
            {amount(p.leader_before_rebates_micro)} USD
          </p>
          <p>
            Original simulated copy net · {amount(p.copy_net_micro)} USD · Without best{" "}
            {amount(p.copy_after_best_micro)} USD
          </p>
          {copy && fills && (
            <p>
              {fills.complete + fills.partial} of{" "}
              {fills.complete + fills.partial + fills.unfilled + fills.skipped + fills.unknown}{" "}
              recorded opportunities filled at least partly. {fills.complete} full · {fills.partial}{" "}
              partial · {fills.unfilled} unfilled · {fills.skipped} skipped · {fills.unknown}{" "}
              unknown. Fees {amount(copy.fees_micro)} USD ·{" "}
              {observationTime(copy.start_ms, zone, true)} to{" "}
              {observationTime(copy.through_ms, zone, true)}
            </p>
          )}
          {p.copy_run && (
            <p>
              Run {p.copy_run} · through {p.copy_sequence}. Maximum delay{" "}
              {p.arrival_max_ms ?? "unknown"} ms · Expiring with one more second{" "}
              {p.expires_with_extra_second ?? "unknown"}.
            </p>
          )}
          {p.copy_contexts.map((x, i) => (
            <p key={i}>
              {x.tags.join(" · ") || "No verified category"} · {x.gains} gains in {x.events} events
              · {amount(x.net)} USD net
            </p>
          ))}
          <p>
            {p.matched_events} matched events · Difference from matched buyers · Lower bound{" "}
            {amount(p.matched_lower_micro)} USD · Without best{" "}
            {amount(p.matched_without_best_micro)} USD
          </p>
        </CollapsibleContent>
      </Collapsible>
    </article>
  )
}

const methods = {
  research: "Buyer research",
  board: "All-time board",
  weekly: "Weekly board",
  pnl: "Net trading result",
  turnover: "Net per dollar traded",
  seed: "Fixed random sample",
}
function Comparison({ report: r }: { report: BuyerReview }) {
  return (
    <Collapsible>
      <CollapsibleTrigger>Compare selection methods</CollapsibleTrigger>
      <CollapsibleContent>
        <p>
          Three places per method · {r.common} eligible across {r.common_methods.length} methods. A
          blank place means no eligible wallet.
        </p>
        {r.schedule && (
          <p>
            {r.schedule.completed} checks · {r.schedule.missing} missed intervals ·{" "}
            {r.schedule.attempts} total attempts. Counts track gross signals, before costs.
          </p>
        )}
        {r.controls.map((c) => {
          const y = r.schedule?.methods.find((m) => m.method === c.method)
          return (
            <div key={c.method} className="border-t py-2 grid gap-1">
              <strong>
                {methods[c.method]} · {c.eligible} eligible
              </strong>
              <p>
                {c.off_board} outside · {c.sparse} one-event · {c.unused} empty
              </p>
              {r.later && (
                <p>
                  {c.repeated} repeated · {c.contradicted} contradicted · {c.unknown} unknown ·{" "}
                  {c.later_positive_copies} positive copy comparisons
                </p>
              )}
              {y && (
                <p>
                  {y.observed} signals · {y.first} distinct wallets · {y.retained} retained ·{" "}
                  {y.lost} lost · {y.recovered} recovered · {y.unknown} unknown · {y.empty_slots}{" "}
                  empty
                  {y.first_ms !== null && " · First after " + y.first_ms + " ms"}
                  {y.attempts_per_observation &&
                    " · " +
                      y.attempts_per_observation[0] +
                      " shared attempts for " +
                      y.attempts_per_observation[1] +
                      " signals"}
                </p>
              )}
              <Collapsible>
                <CollapsibleTrigger>Wallets · {methods[c.method]}</CollapsibleTrigger>
                <CollapsibleContent>
                  {c.picks.length
                    ? c.picks.map((a) => <WalletAddress key={a} address={a} />)
                    : "No qualifying wallets."}
                  {!!c.common_picks.length && (
                    <>
                      <p>Restricted to common coverage</p>
                      {c.common_picks.map((a) => (
                        <WalletAddress key={a} address={a} />
                      ))}
                    </>
                  )}
                </CollapsibleContent>
              </Collapsible>
            </div>
          )
        })}
        <p>
          {r.missed_repeats.length} repeated signals in the {r.audit.length} sampled omissions. This
          cannot establish which method performs best.
        </p>
        {r.missed_repeats.map((a) => (
          <WalletAddress key={a} address={a} />
        ))}
      </CollapsibleContent>
    </Collapsible>
  )
}

function Results({ report: r, zone }: { report: BuyerReview; zone: string }) {
  const number = (a: string) => r.profiles.findIndex((p) => p.address === a) + 1
  return (
    <div className="text-sm wrap-anywhere tabular-nums">
      {r.later_at && (
        <p role="status" className="font-medium pb-2">
          Compared with check {r.later?.cycle} · {observationTime(r.later_at, zone, true)} ·{" "}
          {r.additional_attempts} more attempts recorded.
        </p>
      )}
      {!r.profiles.length && <p>No attributable purchases. Try a different sample.</p>}
      {r.profiles.map((p, i) => (
        <div key={p.address}>
          {r.profiles.length > 1 && <p className="text-caption mt-2">Buyer {i + 1}</p>}
          <Buyer profile={p} later={r.checks.find((c) => c.address === p.address)} zone={zone} />
        </div>
      ))}
      {r.overlap.map((pair) => (
        <p key={pair.left + pair.right}>
          Buyers {number(pair.left)} and {number(pair.right)} · {pair.common} of {pair.union} events
          shared · {pair.parallel} same side · {pair.opposing} opposite · {pair.unresolved} unclear
        </p>
      ))}
      <Comparison report={r} />
      <Collapsible>
        <CollapsibleTrigger>Coverage and outcome checks</CollapsibleTrigger>
        <CollapsibleContent className="grid gap-1">
          <p>
            {r.population} wallets · {r.outside} outside both boards · {r.excluded_rows} rows
            excluded · {r.attempts} attempts{" "}
            {r.frozen ? "at publication" : "on this grant at review"}.{" "}
            {r.more && "Only part of the source was read."}
          </p>
          <p>
            Outcomes · {r.settlements}
            {r.settlement_at && " at " + observationTime(r.settlement_at, zone, true)} · {r.reused}{" "}
            reused · {r.pending} pending · {r.omitted} omitted.
          </p>
          {r.earliest_retained_at && (
            <p>Oldest reused outcome · {observationTime(r.earliest_retained_at, zone, true)}</p>
          )}
          <p>
            {r.frozen
              ? "Selection recorded at publication."
              : "Reconstructed from the retained sample."}{" "}
            Gross gains are descriptive. A copy needs its own recorded simulation.
          </p>
        </CollapsibleContent>
      </Collapsible>
    </div>
  )
}

function ReviewBody({
  sample,
  completed,
  selected,
  zone,
  build,
  board,
  restore: returning,
  disabled,
}: Props) {
  const restore = returning?.target
  const [automatic, setAutomatic] = useState(restore?.researchPicks ?? false)
  const [follow, setFollow] = useState<number | null>(restore?.later?.cycle ?? null)
  const [choice, setChoice] = useState<string>()
  const addresses = automatic ? [] : selected
  const first = useReview(sample, addresses)
  const { cycle } = sample.publication
  const later = Number(choice ?? completed)
  const second = useReview(sample, addresses, follow, first.data)
  const request = follow && first.data ? second : first
  const compared = follow && second.data
  const mismatch = !!(
    compared &&
    restore?.later?.cycle === follow &&
    restore.later.revision !== compared.later?.revision
  )
  const report = compared && !mismatch ? compared : first.data
  const ready = !request.error && !mismatch && !request.isFetching && (!follow || !!compared)
  return (
    <>
      <SheetHeader>
        <SheetTitle tabIndex={-1} id="buyer-evidence-title">
          Buyer evidence{cycle && " · Check " + cycle}
        </SheetTitle>
        <SheetDescription>
          {observationTime(sample.basis.observed_at, zone, true)} ·{" "}
          {addresses.length ? "Your picks" : "Up to three research picks"}. One share per event at
          the first unambiguous purchase, held to settlement before costs.
        </SheetDescription>
      </SheetHeader>
      <div className="flex flex-wrap gap-2">
        {!!selected.length && (
          <Button
            variant="outline"
            onClick={() => {
              setAutomatic(!automatic)
              setFollow(null)
            }}
          >
            {automatic ? "Review my picks" : "Show research picks"}
          </Button>
        )}
        {follow ? (
          <Button
            variant="outline"
            onClick={() => {
              setChoice(String(follow))
              setFollow(null)
            }}
          >
            Original only
          </Button>
        ) : cycle && completed && completed > cycle && first.data?.frozen ? (
          <>
            {completed > cycle + 1 && (
              <Label>
                Later check
                <Input
                  name="later-check"
                  type="number"
                  className="w-24"
                  min={cycle + 1}
                  max={completed}
                  value={choice ?? completed}
                  onChange={(e) => setChoice(e.target.value)}
                />
              </Label>
            )}
            <Button
              variant="outline"
              disabled={!Number.isSafeInteger(later) || later <= cycle || later > completed}
              onClick={() => setFollow(later)}
            >
              {later > cycle && later <= completed && Number.isInteger(later)
                ? "Compare with check " + later
                : "Compare checks"}
            </Button>
          </>
        ) : null}
      </div>
      {cycle && completed && completed > 1 && cycle === completed && (
        <p className="text-caption">Open an earlier check to compare its picks with this one.</p>
      )}
      {request.isFetching && <p role="status">Reading retained evidence…</p>}
      {(request.error || mismatch) && (
        <Alert>
          {mismatch ? "The later check changed. Reopen the schedule." : request.error?.message}{" "}
          {first.data && "Showing the original check."}
          <Button
            id="buyer-budget"
            variant="outline"
            onClick={() => request.refetch()}
            disabled={request.isFetching}
          >
            Retry review
          </Button>
        </Alert>
      )}
      {report && (
        <>
          <Results report={report} zone={zone} />
          {!build && completed && !disabled && (
            <p>This review is read-only. Start a new search to check a current budget.</p>
          )}
          {build && !!report.profiles.length && (
            <Button
              variant="outline"
              id={ready && !disabled && completed ? "buyer-budget" : undefined}
              disabled={!ready || disabled || !completed}
              onClick={() =>
                build({
                  origin: "Buyer research",
                  publication: sample.publication,
                  later: report.later ?? undefined,
                  researchPicks: !addresses.length,
                  picks: report.profiles.map((p) =>
                    researchPick(p.address, {
                      ...board,
                      source: "Buyer research",
                      observed_at: report.observed_at,
                      provider_at: null,
                    })
                  ),
                })
              }
            >
              Check {report.profiles.length === 1 ? "buyer" : report.profiles.length + " buyers"} in
              Builder
            </Button>
          )}
        </>
      )}
    </>
  )
}

export function ReviewBuyers(props: Props) {
  const source = props.restore?.target.publication
  const current = props.sample.publication
  const resume =
    !!source &&
    source.reference === current.reference &&
    source.cycle === current.cycle &&
    source.revision === current.revision
  return (
    <Sheet
      defaultOpen={resume}
      onOpenChange={(open) => {
        if (!open) props.restore?.dismiss()
      }}
    >
      <SheetTrigger
        render={
          <Button
            className="justify-self-start"
            variant="outline"
            disabled={props.disabled || !props.completed}
          />
        }
      >
        Review buyer evidence
      </SheetTrigger>
      <SheetContent
        className="w-full max-w-[38rem]"
        initialFocus={() =>
          document.getElementById("buyer-budget") ?? document.getElementById("buyer-evidence-title")
        }
      >
        <ReviewBody {...props} restore={resume ? props.restore : undefined} />
      </SheetContent>
    </Sheet>
  )
}
