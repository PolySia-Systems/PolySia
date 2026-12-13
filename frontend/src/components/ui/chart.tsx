import * as React from "react"
import { cn } from "cn"
import * as RechartsPrimitive from "recharts"
const INITIAL_DIMENSION = { width: 320, height: 200 } as const
function ChartContainer({
  className,
  children,
  initialDimension = INITIAL_DIMENSION,
  ...props
}: React.ComponentProps<"div"> & {
  children: React.ComponentProps<typeof RechartsPrimitive.ResponsiveContainer>["children"]
  initialDimension?: {
    width: number
    height: number
  }
}) {
  return (
    <div
      data-slot="chart"
      className={cn(
        "flex min-w-0 justify-center text-xs tabular-nums focus-within:outline-2 focus-within:outline-offset-2 focus-within:outline-ring [&_.recharts-surface]:outline-none forced-colors:[&_.recharts-rectangle]:fill-[CanvasText]",
        className
      )}
      {...props}
    >
      <RechartsPrimitive.ResponsiveContainer initialDimension={initialDimension}>
        {children}
      </RechartsPrimitive.ResponsiveContainer>
    </div>
  )
}

const ChartTooltip = RechartsPrimitive.Tooltip
export { ChartContainer, ChartTooltip }
