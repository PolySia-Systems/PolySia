import * as React from "react"
import { cn } from "cn"

export type Spacing = "auto" | "standard" | "compact"
export const TableSpacing = React.createContext<Spacing>("auto")

// Let controls and wrapped content grow the row. The compact two-line
// rhythm applies only to opted-in tables with room for both measures.
function Table({
  className,
  density,
  ...props
}: React.ComponentProps<"table"> & {
  density?: "rankings" | "records"
}) {
  const preference = React.useContext(TableSpacing)
  const spacing = density && preference
  const records = density === "records"
  return (
    <div data-slot="table-container" className="relative w-full overflow-x-auto @container/density">
      {spacing === "compact" && (
        <p
          className={cn(
            "text-caption text-muted-foreground py-1",
            records
              ? "pointer-fine:@min-[18rem]/density:hidden"
              : "pointer-fine:@min-[36rem]/density:hidden"
          )}
        >
          Extra room for touch or narrow columns. Compact stays saved.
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
            "pointer-fine:@min-[18rem]/density:[&>:is(thead,tbody,tfoot)>tr]:h-record",
          density === "rankings" && "[&>tbody>tr>td]:h-row",
          density === "rankings" &&
            spacing !== "standard" &&
            "@max-[36rem]/density:[&>tbody>tr>td]:h-14",
          density === "rankings" &&
            spacing === "auto" &&
            "[@media(height<60rem)_and_(pointer:fine)]:@min-[36rem]/density:[&>tbody>tr>td]:h-dense-row",
          density === "rankings" &&
            spacing === "compact" &&
            "pointer-fine:@min-[36rem]/density:[&>tbody>tr>td]:h-dense-row",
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
        "border-b transition-colors data-[current]:hover:bg-primary/5 data-[current=true]:bg-picked data-[current=true]:shadow-current forced-colors:data-[current=true]:outline-2 has-[button:focus-visible]:outline-2 has-[button:focus-visible]:-outline-offset-2 has-[button:focus-visible]:outline-ring",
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
