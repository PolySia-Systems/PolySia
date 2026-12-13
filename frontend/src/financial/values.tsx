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
