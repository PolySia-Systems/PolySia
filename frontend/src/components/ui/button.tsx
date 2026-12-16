import { Button as ButtonPrimitive } from "@base-ui/react/button"
import { cva, type VariantProps } from "class-variance-authority"
import { cn } from "cn"

const buttonVariants = cva(
  "group/button inline-flex min-h-target min-w-target shrink-0 items-center justify-center rounded-control border border-transparent bg-clip-padding text-sm font-medium max-w-full wrap-anywhere transition-colors select-none active:not-aria-[haspopup]:translate-y-px disabled:pointer-events-none disabled:opacity-50 aria-disabled:cursor-not-allowed aria-disabled:bg-muted aria-disabled:text-muted-foreground aria-disabled:hover:bg-muted aria-invalid:border-destructive [&_svg]:pointer-events-none [&_svg]:shrink-0 [&_svg:not([class*='size-'])]:size-4",
  {
    variants: {
      variant: {
        default: "bg-button text-primary-foreground hover:bg-button/90",
        plain: "border-0 rounded-none bg-transparent p-0",
        navigation:
          "border-0 rounded-none bg-transparent p-0 relative inline-flex min-w-target justify-center min-h-target items-center gap-2 [&_svg]:size-4.5 hover:text-primary aria-[current=page]:text-nav-current aria-[current=page]:after:absolute aria-[current=page]:after:inset-x-0 aria-[current=page]:after:-bottom-px aria-[current=page]:after:h-[3px] aria-[current=page]:after:rounded-t-sm aria-[current=page]:after:bg-current",
        sort: "border-0 rounded-none bg-transparent p-0 gap-1 justify-end text-end aria-disabled:text-primary hover:text-primary",
        record:
          "grid justify-stretch items-start gap-1 text-start rounded-panel border-border bg-surface hover:border-primary p-4 font-normal",
        outline:
          "border-border bg-surface text-foreground shadow-panel hover:bg-muted aria-expanded:bg-muted",
        ghost:
          "hover:bg-muted hover:text-foreground aria-expanded:bg-muted aria-expanded:text-foreground",
      },
      size: {
        default: "gap-1.5 px-3.5",
        plain: "",
        icon: "size-target",
        responsive:
          "gap-1.5 px-3.5 max-[760px]:size-target max-[760px]:px-0 max-[760px]:[&>:not(:first-child)]:hidden",
      },
    },
    defaultVariants: { variant: "default", size: "default" },
  }
)

function Button({
  className,
  variant,
  size,
  ...props
}: ButtonPrimitive.Props & VariantProps<typeof buttonVariants>) {
  return (
    <ButtonPrimitive
      data-slot="button"
      className={cn(buttonVariants({ variant, size, className }))}
      {...props}
    />
  )
}

export { Button }
