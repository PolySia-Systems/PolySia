import type { ExploreBoardResponse as ResearchBoard } from "@/generated/api/types.gen"
import { hasVolume } from "@/domain/ranking"
export { hasVolume }
import { metricKeys } from "@/domain/ranking"
export { metricKeys }
export type Sample = import("@/generated/api/types.gen").ExploreSampleResponse
export type Board = ResearchBoard & { discovery?: Omit<Sample, "ranked"> & { withheld: number } }
export type Trader = Board["rows"][number]
export type Market = Board["family"]
export type Period = Board["period"]
export type Metric = Board["sort"]
export const metrics = { pnl: "PnL", volume: "Volume" } satisfies Record<Metric, string>
export const presentation = { pnl: "change", volume: "amount" } as const satisfies Record<
  Metric,
  string
>
export const metricNames = { ...metrics, pnl: "Profit and loss" }
export const metricOptions = (family: Market) =>
  metricKeys.filter((key) => key !== "volume" || hasVolume(family))
