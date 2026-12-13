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
  label: string
  value: K
  options: Record<K, string>
  onChange: (value: K) => void
}

export function ChoiceMenu<K extends string>({
  label,
  value,
  options,
  onChange,
  icon,
}: Choice<K> & { icon?: ReactNode }) {
  const items = (Object.keys(options) as K[]).map((key) => ({ label: options[key], value: key }))
  return (
    <Select
      items={items}
      value={value}
      onValueChange={(key) => {
        if (key) onChange(key)
      }}
    >
      <SelectTrigger aria-label={label}>
        {icon}
        <SelectValue />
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
  label,
  value,
  options,
  onChange,
  icons,
}: Choice<K> & { icons?: Record<K, ReactNode> }) {
  return (
    <ToggleGroup
      aria-label={label}
      spacing={0}
      value={[value]}
      onValueChange={(keys) => {
        const key = keys[0] as K
        if (key && key in options) onChange(key)
      }}
    >
      {(Object.keys(options) as K[]).map((k) => (
        <ToggleGroupItem key={k} value={k}>
          {icons?.[k]}
          {options[k]}
        </ToggleGroupItem>
      ))}
    </ToggleGroup>
  )
}
