import { Checkbox as CheckboxPrimitive } from "@base-ui/react/checkbox"
import { cn } from "cn"
import { CheckIcon } from "lucide-react"
import type { ReactNode } from "react"

function Checkbox({
  className,
  uncheckedIcon,
  ...props
}: CheckboxPrimitive.Root.Props & { uncheckedIcon?: ReactNode }) {
  return (
    <CheckboxPrimitive.Root
      data-slot="checkbox"
      className={cn(
        "group/check relative flex size-[1.075rem] shrink-0 items-center justify-center rounded-[4px] border border-check transition-colors disabled:cursor-not-allowed disabled:opacity-50 aria-invalid:border-destructive dark:bg-input/30 data-checked:border-primary data-checked:bg-primary data-checked:text-primary-foreground dark:data-checked:bg-primary",
        className
      )}
      {...props}
    >
      {uncheckedIcon && (
        <span aria-hidden className="grid place-content-center group-data-checked/check:hidden">
          {uncheckedIcon}
        </span>
      )}
      <CheckboxPrimitive.Indicator
        data-slot="checkbox-indicator"
        className="grid place-content-center text-current transition-none [&>svg]:size-3.5"
      >
        <CheckIcon />
      </CheckboxPrimitive.Indicator>
    </CheckboxPrimitive.Root>
  )
}

export { Checkbox }
