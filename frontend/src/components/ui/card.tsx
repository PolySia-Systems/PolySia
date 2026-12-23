import * as React from "react"
import { cn } from "cn"

function Card({
  as: Element = "div",
  className,
  ...props
}: React.HTMLAttributes<HTMLElement> & { as?: "div" | "section" | "aside" | "ol" }) {
  return (
    <Element
      data-slot="card"
      className={cn(
        "flex min-w-0 flex-col overflow-hidden rounded-panel border bg-card text-sm text-foreground shadow-panel motion-safe:transition-colors",
        className
      )}
      {...props}
    />
  )
}
export { Card }
