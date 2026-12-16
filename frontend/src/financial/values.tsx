import type { EntryQuote } from "@/domain/strategy"
import { observationTime } from "@/platform/format/time"
import { Fragment } from "react"
import { formatDecimal } from "./decimal"

export function MetricValue({ value, kind }: { value: string | null; kind: "amount" | "change" }) {
  const signed = kind === "change"
  const tone = !signed
    ? ""
    : value === null || !/[1-9]/.test(value)
      ? "flat"
      : value.startsWith("-")
        ? "loss"
        : "gain"
  const formatted = formatDecimal(value, tone === "gain")
  return (
    <bdi
      dir="ltr"
      data-metric={kind}
      className={
        "tabular-nums wrap-anywhere tracking-[-.012em] " +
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
    </bdi>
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
