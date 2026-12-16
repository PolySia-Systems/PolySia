import { Toggle as TogglePrimitive } from "@base-ui/react/toggle"
import { ToggleGroup as ToggleGroupPrimitive } from "@base-ui/react/toggle-group"
import { cn } from "cn"

function ToggleGroup({ className, ...props }: ToggleGroupPrimitive.Props) {
  return (
    <ToggleGroupPrimitive
      data-slot="toggle-group"
      className={cn(
        "flex max-w-full flex-wrap w-fit items-center rounded-[calc(var(--part-control-curve)+3px)] bg-muted p-[3px] text-muted-foreground data-vertical:flex-col",
        className
      )}
      {...props}
    />
  )
}
function ToggleGroupItem({
  className,
  variant,
  ...props
}: TogglePrimitive.Props & { variant?: "record" | "journal" }) {
  return (
    <TogglePrimitive
      data-slot="toggle-group-item"
      className={cn(
        "inline-flex min-h-target min-w-target flex-auto items-center justify-center gap-2 rounded-control px-4 text-sm font-medium whitespace-normal wrap-anywhere transition-colors hover:text-foreground focus-visible:z-10 disabled:opacity-50 data-pressed:bg-surface data-pressed:text-primary data-pressed:shadow-pressed forced-colors:data-pressed:outline-2 [&_svg]:pointer-events-none [&_svg]:size-4 [&_svg]:shrink-0 max-[760px]:gap-1.5 max-[760px]:px-2 max-[760px]:text-caption @max-[26rem]:px-1 @max-[22rem]:[&_svg]:hidden",
        variant === "record" &&
          "grid justify-stretch items-start gap-1 text-start border bg-surface p-4 hover:border-primary data-pressed:bg-picked font-normal data-pressed:shadow-current data-pressed:text-foreground",
        variant === "journal" &&
          "text-start flex items-start gap-3 p-4 w-full hover:bg-muted data-pressed:bg-picked data-pressed:shadow-current data-pressed:text-foreground justify-start rounded-none font-normal focus-visible:-outline-offset-3 text-sm wrap-anywhere",
        className
      )}
      {...props}
    />
  )
}
export { ToggleGroup, ToggleGroupItem }
