import type { AssessedWallet } from "@/generated/api/types.gen"
import { decimal, exact } from "@/domain/strategy"
import type { EntryQuote } from "@/domain/strategy"
import { observationTime } from "@/platform/format/time"
import { Fragment } from "react"
import { formatDecimal } from "./decimal"

function scale(value: string | null) {
  return value?.split(".")[1]?.length ?? 0
}

export function columnScale(values: (string | null)[]) {
  return Math.max(0, ...values.map(scale))
}

export function MetricValue({
  value,
  kind,
  decimals,
}: {
  value: string | null
  kind: "amount" | "change"
  decimals?: number
}) {
  const signed = kind === "change"
  const tone = !signed
    ? ""
    : value === null || !/[1-9]/.test(value)
      ? "flat"
      : value.startsWith("-")
        ? "loss"
        : "gain"
  // Measure the actual tabular glyphs. A browser's ch unit can differ from
  // a rendered digit. Generated spacing stays out of text, speech and copy.
  const tail = value === null || !decimals ? 0 : decimals - scale(value)
  const formatted = formatDecimal(value, tone === "gain")
  return (
    <bdi
      dir="ltr"
      data-metric={kind}
      className={
        "tabular-nums wrap-anywhere " +
        (decimals ? "inline-block max-w-full text-end tracking-normal " : "tracking-[-.012em] ") +
        (signed ? "font-[570] " : "") +
        (tone === "gain" ? "text-gain" : tone === "loss" ? "text-loss" : "")
      }
    >
      {formatted.length <= 12
        ? formatted
        : formatted.split(/(?<=,)/).map((group, index) => (
            <Fragment key={index}>
              {index > 0 && <wbr />}
              {group}
            </Fragment>
          ))}
      {tail > 0 && (
        <span
          aria-hidden="true"
          data-reserve={(scale(value) ? "" : ".") + "0".repeat(tail)}
          className="invisible select-none after:content-[attr(data-reserve)]"
        />
      )}
    </bdi>
  )
}

// The decision validator binds this buy and book to one outcome and observation.
// An unsupported observation can carry arbitrary source precision. Never project it.
export function PriceComparison({
  decision,
}: {
  decision: Pick<AssessedWallet, "sample" | "status">
}) {
  const { sample, status } = decision
  const book = sample?.book
  if (status === "insufficient_evidence" || sample?.stale || !sample?.price || !book) return null
  const ask = exact(book.ask)
  const difference = ask - exact(sample.price)
  const distance = decimal(difference < 0n ? -difference : difference)
  return (
    <p className="tabular-nums wrap-anywhere">
      Ask vs leader buy ·{" "}
      <span className="text-price-direction font-medium">
        {difference === 0n ? (
          "Same price"
        ) : (
          <>
            <span aria-hidden>{difference > 0n ? "↑" : "↓"}</span> {distance} USD/share{" "}
            {difference > 0n ? "higher" : "lower"}
          </>
        )}
      </span>
      <br />
      {book.bid === undefined ? (
        "Spread unavailable · no bid"
      ) : (
        <>Bid–ask spread · {decimal(ask - exact(book.bid))} USD/share</>
      )}
    </p>
  )
}

export function QuoteCost({ quote: q, zone }: { quote: EntryQuote; zone: string }) {
  return (
    <p className="mt-2">
      At {observationTime(q.source_at, zone, true)}, the modeled request was for{" "}
      {q.requested_shares} shares at a cost of {formatDecimal(q.gross_usd)} USD plus{" "}
      {formatDecimal(q.assumed_fee_usd)} USD assumed fees. Modeled reserve{" "}
      {formatDecimal(q.reserve_usd)} USD. Shares round down to hundredths and fees up to millionths
      of a dollar.
    </p>
  )
}
