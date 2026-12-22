import { validSuggestion, type Evidence } from "@/domain/decision"
import { observationTime } from "@/platform/format/time"
import { MetricValue } from "./values"

export function ResearchAdvice({ record, zone }: { record: Evidence; zone: string }) {
  const review = record.suggestion
  if (!review) return null
  if (!validSuggestion(record)) return <p>Research details do not match this assessment.</p>
  const { proposal, source, simulation, profile } = review
  return (
    <div className="my-2 grid gap-1 text-sm">
      <strong>
        {
          {
            review_fixed: "Review a fixed entry in an inactive draft",
            counterevidence: "Research suggests caution even at this price",
            no_fit: "The amount does not fit the sampled buy",
            need_evidence: "More evidence needed before suggesting a draft",
          }[review.action]
        }
      </strong>
      {proposal && (
        <p>
          <MetricValue kind="amount" value={proposal.entry_usd} /> USD per entry from{" "}
          <MetricValue kind="amount" value={proposal.budget_usd} /> USD. Price check cutoff{" "}
          {observationTime(review.valid_through_ms!, zone, true)}.
        </p>
      )}
      {review.later && review.comparison && (
        <p>
          Check {review.later.cycle} ·{" "}
          {
            {
              contradicted: "The earlier gain did not repeat.",
              repeated: "The gross gain repeated before costs.",
              unknown: "The later evidence is inconclusive.",
            }[review.comparison.result]
          }
        </p>
      )}
      <p className="text-caption text-muted-foreground">
        {source.cycle ? "Check " + source.cycle : "Buyer sample"} · {profile.direction.settled}{" "}
        settled events · {profile.matched_events} matched.{" "}
        {
          {
            missing: "No recorded copy.",
            incomplete: "Copy evidence is incomplete.",
            different_terms: "The simulation used different terms.",
            same_allocation: "Simulation used the same allocation.",
          }[simulation]
        }{" "}
        No fill or return is guaranteed.
      </p>
    </div>
  )
}
