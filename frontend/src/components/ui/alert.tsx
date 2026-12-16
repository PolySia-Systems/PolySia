import * as React from "react"
import { cn } from "cn"

function Alert({
  className,
  tone = "warning",
  ...props
}: React.ComponentProps<"div"> & { tone?: "info" | "status" | "warning" }) {
  return (
    <div
      data-slot="alert"
      role={tone === "info" ? undefined : tone === "status" ? "status" : "alert"}
      className={cn(
        "mb-4 flex flex-wrap items-center gap-3 rounded-control border p-4 text-sm [&>svg]:size-5 [&>svg]:shrink-0",
        tone === "warning"
          ? "border-warning/20 bg-warning/8 text-warning"
          : "bg-muted text-foreground",
        className
      )}
      {...props}
    />
  )
}
export { Alert }
