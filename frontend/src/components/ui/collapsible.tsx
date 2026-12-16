"use client"

import { ChevronRight } from "lucide-react"
import { cn } from "cn"
import { Collapsible as CollapsiblePrimitive } from "@base-ui/react/collapsible"

function Collapsible({ ...props }: CollapsiblePrimitive.Root.Props) {
  return <CollapsiblePrimitive.Root data-slot="collapsible" {...props} />
}

function CollapsibleTrigger({ className, children, ...props }: CollapsiblePrimitive.Trigger.Props) {
  return (
    <CollapsiblePrimitive.Trigger
      data-slot="collapsible-trigger"
      className={cn(
        "group/disclosure min-h-target flex items-center gap-2 text-start font-medium py-2 hover:text-primary disabled:opacity-50",
        className
      )}
      {...props}
    >
      <ChevronRight
        aria-hidden
        className="size-4 shrink-0 rtl:rotate-180 group-aria-expanded/disclosure:rotate-90 motion-safe:transition-transform"
      />
      {children}
    </CollapsiblePrimitive.Trigger>
  )
}

function CollapsibleContent({ ...props }: CollapsiblePrimitive.Panel.Props) {
  return <CollapsiblePrimitive.Panel data-slot="collapsible-content" {...props} />
}

export { Collapsible, CollapsibleTrigger, CollapsibleContent }
