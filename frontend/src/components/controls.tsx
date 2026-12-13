import { Button } from "@/components/ui/button"
import { CircleAlert } from "lucide-react"
import { Alert } from "@/components/ui/alert"
import type { ReactNode } from "react"
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group"
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select"

type Choice<K extends string> = {
  className?: string
  disabled?: boolean
  label: string
  value: K
  options: Record<K, string>
  onChange: (value: K) => void
}

export function ChoiceMenu<K extends string>({
  className,
  label,
  value,
  options,
  onChange,
  icon,
  prefix,
  disabled,
}: Choice<K> & { icon?: ReactNode; prefix?: string }) {
  const items = (Object.keys(options) as K[]).map((key) => ({ label: options[key], value: key }))
  return (
    <Select
      disabled={disabled}
      items={items}
      value={value}
      onValueChange={(key) => {
        if (key) onChange(key)
      }}
    >
      <SelectTrigger
        className={[
          "@max-[46rem]:gap-1.5 @max-[46rem]:px-2 @max-[46rem]:text-caption",
          className,
        ].join(" ")}
        aria-label={label}
      >
        {icon}
        <SelectValue>{prefix ? prefix + options[value] : undefined}</SelectValue>
      </SelectTrigger>
      <SelectContent align="end" alignItemWithTrigger={false}>
        <SelectGroup>
          {items.map((item) => (
            <SelectItem key={item.value} value={item.value}>
              {item.label}
            </SelectItem>
          ))}
        </SelectGroup>
      </SelectContent>
    </Select>
  )
}

export function Segments<K extends string>({
  className,
  label,
  value,
  options,
  onChange,
  icons,
  itemClassName,
}: Choice<K> & { icons?: Record<K, ReactNode>; itemClassName?: string }) {
  return (
    <ToggleGroup
      aria-label={label}
      className={className}
      value={[value]}
      onValueChange={(keys) => {
        const key = keys[0] as K
        if (key && key in options) onChange(key)
      }}
    >
      {(Object.keys(options) as K[]).map((k) => (
        <ToggleGroupItem className={itemClassName} key={k} value={k}>
          {icons?.[k]}
          {options[k]}
        </ToggleGroupItem>
      ))}
    </ToggleGroup>
  )
}

export function ReadFailure({
  error,
  retry,
  retained,
  children,
}: {
  error: Error
  retry: () => void
  retained?: boolean
  children?: ReactNode
}) {
  return (
    <Alert>
      <CircleAlert />
      <span>
        {error.message} {retained ? "Showing the last verified page." : ""}
      </span>
      {children}
      <Button variant="outline" onClick={retry}>
        Retry
      </Button>
    </Alert>
  )
}
