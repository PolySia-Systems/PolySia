import type { Metric } from "@/market"
// Preserve the signed decimal and all trailing zeros. Only chart geometry uses Number.
const formatter = new Intl.NumberFormat("en-US")
function amount(value: string | null, positive: boolean) {
  if (value === null) return "—"
  const negative = value.startsWith("-")
  const [whole, fraction] = value.replace(/^-/, "").split(".")
  return (
    (negative ? "−" : positive ? "+" : "") +
    formatter.format(BigInt(whole)) +
    (fraction ? "." + fraction : "")
  )
}

export function MetricValue({ value, metric }: { value: string | null; metric: Metric }) {
  const signed = metric === "pnl"
  const tone = !signed
    ? ""
    : value === null || !/[1-9]/.test(value)
      ? "flat"
      : value.startsWith("-")
        ? "loss"
        : "gain"
  return (
    <bdi
      data-metric={metric}
      className={
        "tabular-nums wrap-anywhere tracking-[-.012em] " +
        (signed ? "font-[570] " : "") +
        (tone === "gain" ? "text-gain" : tone === "loss" ? "text-loss" : "")
      }
    >
      {amount(value, tone === "gain")}
    </bdi>
  )
}
