import * as React from "react"
import { cn } from "cn"

function Alert({ className, ...props }: React.ComponentProps<"div">) {
  return (
    <div
      data-slot="alert"
      role="alert"
      className={cn(
        "mb-4 flex flex-wrap items-center gap-3 rounded-lg border border-warning/20 bg-warning/8 p-4 text-sm text-warning [&>svg]:size-5 [&>svg]:shrink-0",
        className
      )}
      {...props}
    />
  )
}
export { Alert }
