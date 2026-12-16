import {
  Sheet,
  SheetTrigger,
  SheetClose,
  SheetContent,
  SheetTitle,
  SheetDescription,
  SheetHeader,
} from "@/components/ui/sheet"
import { Button } from "@/components/ui/button"
import { ReadFailure } from "@/components/controls"
import { observationTime } from "@/platform/format/time"
import { useRules, type Identity } from "./state/market"
import type { NamedMarket } from "@/domain/target"
type RulesProps = {
  identity: Identity
  outcome: string
  zone?: string
  anchor?: string
  choose?: (market: NamedMarket) => void
}
export function RulesLink(props: RulesProps) {
  return (
    <Sheet>
      <SheetTrigger id={props.anchor} render={<Button variant="outline" />}>
        Inspect market rules
      </SheetTrigger>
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
function Rules({ identity, outcome, zone = "UTC", anchor, choose }: RulesProps) {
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
          {choose &&
            anchor &&
            (data.question?.trim() && !data.stale && !error && !result.isFetching ? (
              <SheetClose
                render={<Button />}
                onClick={() =>
                  choose({
                    ...identity,
                    outcome,
                    question: data.question!,
                    observed_at: data.observed_at,
                    anchor,
                  })
                }
              >
                Use this market
              </SheetClose>
            ) : (
              <p className="text-warning">
                A current, matching market and outcome are required for Builder.
              </p>
            ))}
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
