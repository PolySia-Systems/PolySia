import type { LucideIcon } from "lucide-react"
import type { ReactNode } from "react"
import { Segments } from "@/components/controls"

export function SectionTabs<K extends string>({
  label,
  items,
  selected,
  choose,
}: {
  label: string
  items: readonly (readonly [K, LucideIcon])[]
  selected: K
  choose: (value: K) => void
}) {
  const options: Partial<Record<K, string>> = {}
  for (const [name] of items) options[name] = name
  const icons = Object.fromEntries(
    items.map(([name, Icon]) => [name, <Icon key={name} aria-hidden />])
  ) as Record<K, ReactNode>
  return (
    <div className="wsub">
      <Segments
        label={label}
        options={options}
        icons={icons}
        value={selected}
        onChange={choose}
        className="wtab rounded-none bg-transparent p-0"
        itemClassName="rounded-none px-0 data-pressed:bg-transparent data-pressed:shadow-none"
      />
    </div>
  )
}
