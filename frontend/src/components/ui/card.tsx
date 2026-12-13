import * as React from "react"
import { cn } from "cn"

function Card({ className, ...props }: React.ComponentProps<"div">) {
  return (
    <div
      data-slot="card"
      className={cn(
        "flex min-w-0 flex-col overflow-hidden rounded-panel border bg-card text-sm text-foreground shadow-panel",
        className
      )}
      {...props}
    />
  )
}
export { Card }
