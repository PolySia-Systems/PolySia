import { Toggle as TogglePrimitive } from "@base-ui/react/toggle"
import { ToggleGroup as ToggleGroupPrimitive } from "@base-ui/react/toggle-group"
import { cn } from "cn"

function ToggleGroup({ className, ...props }: ToggleGroupPrimitive.Props) {
  return (
    <ToggleGroupPrimitive
      data-slot="toggle-group"
      className={cn(
        "flex max-w-full flex-wrap w-fit items-center rounded-[calc(var(--radius)+3px)] bg-muted p-[3px] text-muted-foreground data-vertical:flex-col",
        className
      )}
      {...props}
    />
  )
}
function ToggleGroupItem({ className, ...props }: TogglePrimitive.Props) {
  return (
    <TogglePrimitive
      data-slot="toggle-group-item"
      className={cn(
        "inline-flex min-h-target min-w-target flex-auto items-center justify-center gap-2 rounded-control px-4 text-sm font-medium whitespace-normal wrap-anywhere transition-colors hover:text-foreground focus-visible:z-10 disabled:opacity-50 data-pressed:bg-surface data-pressed:text-primary data-pressed:shadow-pressed forced-colors:data-pressed:outline-2 [&_svg]:pointer-events-none [&_svg]:size-4 [&_svg]:shrink-0 max-[760px]:gap-1.5 max-[760px]:px-2 max-[760px]:text-caption @max-[26rem]:px-1 @max-[22rem]:[&_svg]:hidden",
        className
      )}
      {...props}
    />
  )
}
export { ToggleGroup, ToggleGroupItem }
