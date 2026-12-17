"use client"

import * as React from "react"
import { Dialog as SheetPrimitive } from "@base-ui/react/dialog"
import { cn } from "cn"

import { Button } from "@/components/ui/button"
import { XIcon } from "lucide-react"

function Sheet({ ...props }: SheetPrimitive.Root.Props) {
  return <SheetPrimitive.Root data-slot="sheet" {...props} />
}

function SheetTrigger({ ...props }: SheetPrimitive.Trigger.Props) {
  return <SheetPrimitive.Trigger data-slot="sheet-trigger" {...props} />
}

const SheetClose = SheetPrimitive.Close

function SheetPortal({ ...props }: SheetPrimitive.Portal.Props) {
  return <SheetPrimitive.Portal data-slot="sheet-portal" {...props} />
}

function SheetOverlay({ className, ...props }: SheetPrimitive.Backdrop.Props) {
  return (
    <SheetPrimitive.Backdrop
      data-slot="sheet-overlay"
      className={cn(
        "fixed inset-0 z-50 bg-scrim/10 transition-opacity duration-150 data-ending-style:opacity-0 data-starting-style:opacity-0 supports-backdrop-filter:backdrop-blur-xs",
        className
      )}
      {...props}
    />
  )
}

const edges = {
  right:
    "inset-y-0 right-0 h-full border-l data-ending-style:translate-x-10 data-starting-style:translate-x-10",
  left: "inset-y-0 left-0 h-full border-r data-ending-style:-translate-x-10 data-starting-style:-translate-x-10",
  top: "inset-x-0 top-0 max-h-full border-b data-ending-style:-translate-y-10 data-starting-style:-translate-y-10",
  bottom:
    "inset-x-0 bottom-0 max-h-full border-t data-ending-style:translate-y-10 data-starting-style:translate-y-10",
}
function SheetContent({
  className,
  children,
  side = "right",
  showCloseButton = true,
  ...props
}: SheetPrimitive.Popup.Props & { side?: keyof typeof edges; showCloseButton?: boolean }) {
  return (
    <SheetPortal>
      <SheetOverlay />
      <SheetPrimitive.Popup
        data-slot="sheet-content"
        className={cn(
          "@container fixed z-50 flex flex-col gap-4 overflow-y-auto overscroll-contain bg-popover bg-clip-padding wrap-anywhere p-5 text-sm text-popover-foreground shadow-lg transition duration-200 ease-in-out sm:p-7 max-[420px]:p-[clamp(1rem,5vw,1.25rem)] data-ending-style:opacity-0 data-starting-style:opacity-0",
          edges[side],
          className
        )}
        {...props}
      >
        {children}

        {showCloseButton && (
          <SheetClose
            data-slot="sheet-close"
            render={<Button variant="ghost" className="absolute top-3 end-3.5" size="icon" />}
          >
            <XIcon />
            <span className="sr-only">Close</span>
          </SheetClose>
        )}
      </SheetPrimitive.Popup>
    </SheetPortal>
  )
}

function SheetHeader({ className, ...props }: React.ComponentProps<"div">) {
  return (
    <div
      data-slot="sheet-header"
      className={cn("flex flex-col gap-2 pe-10", className)}
      {...props}
    />
  )
}

function SheetTitle({ className, ...props }: SheetPrimitive.Title.Props) {
  return (
    <SheetPrimitive.Title
      data-slot="sheet-title"
      className={cn("font-heading text-xl font-semibold text-foreground", className)}
      {...props}
    />
  )
}

function SheetDescription({ className, ...props }: SheetPrimitive.Description.Props) {
  return (
    <SheetPrimitive.Description
      data-slot="sheet-description"
      className={cn("text-sm text-muted-foreground", className)}
      {...props}
    />
  )
}

export { Sheet, SheetClose, SheetTrigger, SheetContent, SheetHeader, SheetTitle, SheetDescription }
