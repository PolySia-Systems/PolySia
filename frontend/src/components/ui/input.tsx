import * as React from "react"
import { Input as InputPrimitive } from "@base-ui/react/input"
import { cn } from "cn"

const field =
  "min-h-target w-full min-w-0 rounded-control border border-input bg-surface px-2.5 py-1 text-base transition-colors outline-none file:inline-flex file:h-6 file:border-0 file:bg-transparent file:text-sm file:font-medium file:text-foreground placeholder:text-muted-foreground focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50 disabled:pointer-events-none disabled:cursor-not-allowed disabled:bg-muted disabled:opacity-50 aria-invalid:border-destructive aria-invalid:ring-3 aria-invalid:ring-destructive/20 md:text-sm"
// A one-code-unit substitution preserves caret offsets and unfinished edits.
// Leave grouping, signs, controls and precision intact for the field validator.
function decimalText(input: HTMLInputElement) {
  const text = input.value.replace(/[٠-٩۰-۹٫]/g, (digit) =>
    digit === "٫" ? "." : String(digit.charCodeAt(0) & 15)
  )
  if (text !== input.value) {
    const { selectionStart, selectionEnd, selectionDirection } = input
    input.value = text
    input.setSelectionRange(selectionStart, selectionEnd, selectionDirection ?? undefined)
  }
  return text
}

// A semantic ID can double as the form name. Repeated controls without one
// supply a stable, scoped name and leave label associations to their field.
export type FieldIdentity = { name: string } | { id: string }

function Input({
  className,
  type,
  onDecimalChange,
  ...props
}: React.ComponentProps<"input"> &
  FieldIdentity & {
    onDecimalChange?: (text: string) => void
  }) {
  return (
    <InputPrimitive
      type={type}
      data-slot="input"
      autoComplete="off"
      className={cn(field, className)}
      {...props}
      name={props.name ?? props.id}
      inputMode={onDecimalChange ? "decimal" : props.inputMode}
      onChange={
        onDecimalChange
          ? (event) => {
              const composing = (event.nativeEvent as InputEvent).isComposing
              onDecimalChange(
                composing ? event.currentTarget.value : decimalText(event.currentTarget)
              )
            }
          : props.onChange
      }
      onCompositionEnd={
        onDecimalChange
          ? (event) => onDecimalChange(decimalText(event.currentTarget))
          : props.onCompositionEnd
      }
    />
  )
}

function Textarea({ className, ...props }: React.ComponentProps<"textarea"> & FieldIdentity) {
  return (
    <textarea
      data-slot="textarea"
      spellCheck={false}
      autoComplete="off"
      className={cn(field, "p-3", className)}
      {...props}
      name={props.name ?? props.id}
    />
  )
}
export { Input, Textarea }
