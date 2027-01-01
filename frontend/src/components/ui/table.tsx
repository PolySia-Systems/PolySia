import * as React from "react"
import { cn } from "cn"

export type Spacing = "auto" | "standard" | "compact"
export const TableSpacing = React.createContext<Spacing>("auto")

// A horizontal scrollport traps native position:sticky. Move the actual
// header, keeping sorting, pinned columns and keyboard targets in one table.
function keepHeadVisible(host: HTMLDivElement) {
  const table = host.querySelector("table")
  const head = table?.tHead
  if (!table || !head) return
  const update = () => {
    const { top, height } = table.getBoundingClientRect()
    const boundary = document.getElementById("masthead")?.getBoundingClientRect().bottom ?? 0
    const offset = Math.max(0, Math.min(boundary - top, height - head.offsetHeight))
    head.style.translate = offset ? "0 " + offset + "px" : ""
  }
  const reveal = (event: FocusEvent) => {
    const target = event.target
    if (!(target instanceof HTMLElement) || !target.closest("td")) return
    requestAnimationFrame(() => {
      if (target !== document.activeElement || !target.matches(":focus-visible")) return
      if (target.getBoundingClientRect().top < head.getBoundingClientRect().bottom)
        target.scrollIntoView({ block: "center", inline: "nearest", behavior: "instant" })
    })
  }
  const observer = new ResizeObserver(update)
  observer.observe(table)
  observer.observe(head)
  const masthead = document.getElementById("masthead")
  if (masthead) observer.observe(masthead)
  window.addEventListener("scroll", update, { passive: true })
  host.addEventListener("focusin", reveal)
  update()
  return () => {
    window.removeEventListener("scroll", update)
    host.removeEventListener("focusin", reveal)
    observer.disconnect()
    head.style.translate = ""
  }
}

// Let controls and wrapped content grow the row. The compact two-line
// rhythm applies only to opted-in tables with room for both measures.
function Table({
  className,
  density,
  contained,
  ...props
}: React.ComponentProps<"table"> & {
  density?: "rankings" | "comparison" | "records"
  contained?: boolean
}) {
  const preference = React.useContext(TableSpacing)
  const spacing = density && preference
  const records = density === "records"
  const rankings = density === "rankings" || density === "comparison"
  return (
    <div
      ref={rankings && !contained ? keepHeadVisible : undefined}
      data-slot="table-container"
      className={cn(
        "relative w-full overflow-x-auto @container/density",
        contained && "flex-1 min-h-0 overflow-auto scroll-pt-14 overscroll-contain"
      )}
    >
      {spacing === "compact" && (
        <p
          className={cn(
            "text-caption text-muted-foreground py-1",
            records ? "@min-[18rem]/density:hidden" : "@min-[36rem]/density:hidden"
          )}
        >
          Narrow columns need more room. Compact stays saved.
        </p>
      )}
      <table
        data-slot="table"
        data-spacing={spacing}
        className={cn(
          "w-full caption-bottom text-sm",
          records && "[&>:is(thead,tbody,tfoot)>tr]:h-target",
          records &&
            spacing !== "standard" &&
            "@min-[18rem]/density:[&>:is(thead,tbody,tfoot)>tr]:h-record",
          rankings &&
            "[&>thead]:relative [&>thead]:z-10 [&>thead]:bg-muted [&>thead]:shadow-[0_1px_0_var(--border)]",
          density === "rankings" && "[&>tbody>tr>td]:h-row",
          density === "comparison" && "text-caption font-medium [&>tbody>tr>td]:h-comparison-row",
          contained && "[&>thead]:sticky [&>thead]:top-0",
          rankings && spacing !== "standard" && "@max-[36rem]/density:[&>tbody>tr>td]:h-14",
          rankings &&
            spacing === "auto" &&
            (density === "comparison"
              ? "@min-[36rem]/density:[&>tbody>tr>td]:h-comparison-fit"
              : "@min-[36rem]/density:[&>tbody>tr>td]:h-adaptive-row"),
          rankings && spacing === "compact" && "@min-[36rem]/density:[&>tbody>tr>td]:h-dense-row",
          className
        )}
        {...props}
      />
    </div>
  )
}

function TableHeader({ className, ...props }: React.ComponentProps<"thead">) {
  return (
    <thead
      data-slot="table-header"
      className={cn("[&>:is(thead,tbody,tfoot)>tr]:border-b", className)}
      {...props}
    />
  )
}

function TableBody({ className, ...props }: React.ComponentProps<"tbody">) {
  return (
    <tbody
      data-slot="table-body"
      className={cn("[&_tr:last-child]:border-0", className)}
      {...props}
    />
  )
}

function TableRow({ className, ...props }: React.ComponentProps<"tr">) {
  return (
    <tr
      data-slot="table-row"
      className={cn(
        "border-b transition-colors data-[current=false]:hover:bg-hover data-[current=true]:bg-picked data-[current=true]:shadow-current forced-colors:data-[current=true]:outline-2 has-[button:focus-visible]:outline-2 has-[button:focus-visible]:-outline-offset-2 has-[button:focus-visible]:outline-ring",
        className
      )}
      {...props}
    />
  )
}

function TableHead({ className, ...props }: React.ComponentProps<"th">) {
  return (
    <th
      data-slot="table-head"
      className={cn("px-2 text-left align-middle font-medium text-muted-foreground", className)}
      {...props}
    />
  )
}

function TableCell({ className, ...props }: React.ComponentProps<"td">) {
  return <td data-slot="table-cell" className={cn("px-2 align-middle", className)} {...props} />
}

export { Table, TableHeader, TableBody, TableRow, TableHead, TableCell }
