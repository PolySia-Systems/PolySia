import type { ReactNode } from "react"

export type AccountArea = "overview" | "activity" | "positions" | "orders" | "reports"

export function PermissionLayout({
  navigation,
  compact,
  cash,
  exposure,
  decisions,
}: {
  navigation?: ReactNode
  compact?: boolean
  cash: ReactNode
  exposure: ReactNode
  decisions: ReactNode
}) {
  return (
    <div className="grid @min-[56rem]:grid-cols-[minmax(0,1fr)_minmax(0,1.3fr)]">
      {navigation}
      {compact ? <div className="@min-[56rem]:col-span-2 min-w-0">{cash}</div> : cash}
      {exposure}
      {decisions}
    </div>
  )
}
