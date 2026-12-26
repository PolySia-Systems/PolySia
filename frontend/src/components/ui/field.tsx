import { useLayoutEffect, useRef } from "react"
import { Field as BaseField } from "@base-ui/react/field"
import { Input, type FieldIdentity } from "./input"
import { cn } from "cn"
import { Label } from "./label"
function FieldGroup({ className, ...props }: React.ComponentProps<"div">) {
  return (
    <div
      data-slot="field-group"
      className={cn(
        "group/field-group @container/field-group flex w-full flex-col gap-5 data-[slot=checkbox-group]:gap-3 *:data-[slot=field-group]:gap-4",
        className
      )}
      {...props}
    />
  )
}

function Field({ className, ...props }: React.ComponentProps<"div">) {
  return (
    <div
      role="group"
      data-slot="field"
      className={cn(
        "group/field flex w-full flex-col gap-2 data-[invalid=true]:text-destructive",
        className
      )}
      {...props}
    />
  )
}
function FieldLabel({
  className,
  stacked,
  ...props
}: React.ComponentProps<typeof Label> & { stacked?: boolean }) {
  return (
    <Label
      data-slot="field-label"
      className={cn(
        "group/field-label flex w-fit gap-2 leading-snug group-data-[disabled=true]/field:opacity-50",
        stacked && "grid w-full gap-1",
        className
      )}
      {...props}
    />
  )
}

function FieldDescription({ className, ...props }: React.ComponentProps<"p">) {
  return (
    <p
      data-slot="field-description"
      className={cn(
        "text-left text-sm leading-normal font-normal text-muted-foreground group-has-data-horizontal/field:text-balance [[data-variant=legend]+&]:-mt-1.5",
        "last:mt-0 nth-last-2:-mt-1",
        "[&>a]:underline [&>a]:underline-offset-4 [&>a:hover]:text-primary",
        className
      )}
      {...props}
    />
  )
}

export { Field, FieldGroup, FieldDescription, FieldLabel }

function FieldSet({ className, ...props }: React.ComponentProps<"fieldset">) {
  return (
    <fieldset
      data-slot="field-set"
      className={cn("flex min-w-0 flex-col gap-4", className)}
      {...props}
    />
  )
}

function FieldLegend({
  className,
  variant = "legend",
  ...props
}: React.ComponentProps<"legend"> & { variant?: "legend" | "label" }) {
  return (
    <legend
      data-slot="field-legend"
      data-variant={variant}
      className={cn(
        "mb-1.5 font-medium data-[variant=label]:text-sm data-[variant=legend]:text-base",
        className
      )}
      {...props}
    />
  )
}

// Exactly one control per Field. Composite groups retain their own labels and focus order.
export function InputField({
  label,
  description,
  issue,
  containerClass,
  ...input
}: Omit<React.ComponentProps<typeof Input>, "children" | "aria-invalid"> &
  FieldIdentity & {
    label: string
    description?: React.ReactNode
    issue?: string
    containerClass?: string
  }) {
  const group = useRef<HTMLDivElement>(null)
  // An invalid edit can remove a tall preview above the editor in a short window.
  // Keep the label with the active input without moving focus to a message.
  useLayoutEffect(() => {
    const field = group.current
    if (field?.contains(document.activeElement)) field.scrollIntoView({ block: "nearest" })
  }, [issue])
  return (
    <BaseField.Root
      ref={group}
      invalid={!!issue}
      disabled={input.disabled}
      className={cn("flex w-full min-w-0 flex-col gap-2", containerClass)}
    >
      <BaseField.Label
        className={cn("w-fit font-medium leading-snug", issue && "text-destructive")}
      >
        {label}
      </BaseField.Label>
      <Input
        {...input}
        onKeyDown={(e) => {
          input.onKeyDown?.(e)
          if (
            !e.defaultPrevented &&
            e.key === "Enter" &&
            !e.nativeEvent.isComposing &&
            e.currentTarget.form &&
            focusIssue(e.currentTarget.form)
          )
            e.preventDefault()
        }}
      />
      {description && (
        <BaseField.Description className="text-sm text-muted-foreground">
          {description}
        </BaseField.Description>
      )}
      <BaseField.Error match={!!issue} className="text-sm text-destructive wrap-anywhere">
        {issue}
      </BaseField.Error>
    </BaseField.Root>
  )
}
export { FieldSet, FieldLegend }

export function focusIssue(form: HTMLElement) {
  const first = form.querySelector<HTMLElement>(
    'input[aria-invalid="true"],textarea[aria-invalid="true"],[role="combobox"][aria-invalid="true"]'
  )
  first?.focus()
  return !!first
}
