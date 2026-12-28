import type { ReactNode } from "react"

export function PermissionLayout({
  cash,
  exposure,
  decisions,
}: {
  cash: ReactNode
  exposure: ReactNode
  decisions: ReactNode
}) {
  return (
    <div className="grid @min-[56rem]:grid-cols-[minmax(0,1fr)_minmax(0,1.3fr)]">
      {cash}
      {exposure}
      {decisions}
    </div>
  )
}
