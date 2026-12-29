import { Empty, EmptyTitle, EmptyDescription } from "@/components/ui/empty"
import { Button } from "@/components/ui/button"
import { CircleAlert, ArrowLeft, ArrowRight } from "lucide-react"
import { Alert } from "@/components/ui/alert"
import { Component, createRef, useRef, useLayoutEffect, type ReactNode } from "react"
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group"
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select"

type ReadingProps = { children: ReactNode; className?: string }
type ReadingPosition = { control: Element; top: number } | null

// A response can change the height of content above a focused control. Measure the
// control before React commits the response, then compensate before paint.
export class ReadingSection extends Component<ReadingProps, unknown, ReadingPosition> {
  private area = createRef<HTMLElement>()
  getSnapshotBeforeUpdate() {
    const control = document.activeElement
    if (!control || !this.area.current?.contains(control)) return null
    const { top, bottom } = control.getBoundingClientRect()
    return top >= 0 && bottom <= innerHeight + 1 ? { control, top } : null
  }
  componentDidUpdate(_props: ReadingProps, _state: unknown, position: ReadingPosition) {
    if (!position || position.control !== document.activeElement) return
    const offset = position.control.getBoundingClientRect().top - position.top
    if (Math.abs(offset) >= 1) window.scrollBy({ top: offset, behavior: "instant" })
  }
  render() {
    return <section ref={this.area} {...this.props} />
  }
}

export function focusHeading(node: HTMLElement | null) {
  node?.focus()
}

export function useReviewFocus<Args extends unknown[]>(
  open: (...args: Args) => void,
  close: () => void,
  headingId: string,
  unavailable: boolean
) {
  const origin = useRef<HTMLElement | null>(null)
  const actions = useRef<HTMLDivElement>(null)
  useLayoutEffect(() => {
    // A warning inserted above an already focused action can move it off screen.
    if (actions.current?.contains(document.activeElement))
      actions.current.scrollIntoView({ block: "nearest" })
  }, [unavailable])
  function cancel() {
    const target = origin.current
    close()
    requestAnimationFrame(() => {
      const heading = document.getElementById(headingId)
      if (!heading?.getClientRects().length) return
      if (target?.isConnected) target.focus()
      if (document.activeElement !== target) heading.focus()
    })
  }
  return {
    review: (target: HTMLElement, ...args: Args) => {
      origin.current = target
      open(...args)
    },
    actions,
    cancel,
    onKeyDown: (event: React.KeyboardEvent) => {
      if (event.key === "Escape") cancel()
    },
  }
}

// Keep the full hit target. The painted surface sits inside it, so a
// short label never needs a tall box or a stretched drop-down.
const insetFace =
  "relative isolate min-h-target border-0 shadow-none bg-transparent before:pointer-events-none before:absolute before:-z-10 before:inset-x-0 before:inset-y-face-inset before:rounded-control motion-safe:before:transition-colors "

export const toolbar = {
  group: insetFace + "p-0 px-0.5 before:bg-muted before:border before:border-border",
  option:
    insetFace +
    "px-2.5 gap-1.5 text-caption data-pressed:bg-transparent data-pressed:text-foreground data-pressed:font-semibold data-pressed:shadow-none before:inset-y-2! before:rounded-md data-pressed:before:bg-selection data-pressed:before:shadow-pressed hover:before:bg-hover @max-[36rem]:text-xs @max-[36rem]:px-2!",
  field:
    insetFace +
    "w-fit shrink gap-1.5 px-2 py-1 text-caption hover:bg-transparent hover:before:bg-control hover:before:border-input aria-expanded:bg-transparent aria-expanded:before:bg-control @max-[36rem]:text-xs @max-[36rem]:before:border @max-[36rem]:before:border-border @max-[36rem]:before:bg-surface",
  action:
    insetFace +
    "px-3 text-caption font-semibold text-action-ink hover:bg-transparent before:bg-action before:border before:border-action-ink/10 hover:before:bg-action-hover disabled:before:bg-muted disabled:text-muted-foreground @max-[36rem]:px-2.5 @max-[36rem]:text-xs",
}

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
  selectedLabel,
  valueClassName,
  unavailable,
  hideOption,
  placeholder,
  disabled,
  returnToTriggerOnly,
}: Choice<K> & {
  returnToTriggerOnly?: boolean
  icon?: ReactNode
  prefix?: string
  selectedLabel?: string
  valueClassName?: string
  unavailable?: (key: K) => boolean
  hideOption?: (key: K) => boolean
  placeholder?: string
}) {
  const trigger = useRef<HTMLButtonElement>(null)
  const items = (Object.keys(options) as K[])
    .filter((key) => !hideOption?.(key))
    .map((key) => ({ label: options[key], value: key }))
  return (
    <Select
      disabled={disabled}
      items={items}
      value={value || null}
      onValueChange={(key) => {
        if (!disabled && key && Object.hasOwn(options, key) && !unavailable?.(key)) onChange(key)
      }}
    >
      <SelectTrigger
        ref={trigger}
        className={[
          "@max-[46rem]:gap-1.5 @max-[46rem]:px-2 @max-[46rem]:text-caption",
          className,
        ].join(" ")}
        aria-label={label}
      >
        {icon}
        <SelectValue className={valueClassName} placeholder={placeholder}>
          {selectedLabel ?? (prefix ? prefix + options[value] : undefined)}
        </SelectValue>
      </SelectTrigger>
      <SelectContent
        align="end"
        alignItemWithTrigger={false}
        finalFocus={returnToTriggerOnly ? () => trigger.current ?? false : undefined}
      >
        <SelectGroup>
          {items.map((item) => (
            <SelectItem
              disabled={disabled || unavailable?.(item.value)}
              key={item.value}
              value={item.value}
            >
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
  disabled,
  icons,
  itemClassName,
}: Omit<Choice<K>, "value" | "options"> & {
  value?: K
  options: Partial<Record<K, string>>
  icons?: Record<K, ReactNode>
  itemClassName?: string
}) {
  return (
    <ToggleGroup
      disabled={disabled}
      aria-label={label}
      className={className}
      value={value ? [value] : []}
      onValueChange={(keys) => {
        const key = keys[0] as K
        if (!disabled && key && Object.hasOwn(options, key)) onChange(key)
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
  resultsId,
  pending,
  retained,
  children,
}: {
  error: Error
  retry: () => void
  resultsId?: string
  pending?: boolean
  retained?: boolean
  children?: ReactNode
}) {
  return (
    <Alert>
      <CircleAlert />
      <span className="min-w-0 wrap-anywhere">
        {error.message} {retained ? "Showing the last verified page." : ""}
      </span>
      {children}
      <Button
        variant="outline"
        disabled={pending}
        onClick={() => {
          if (resultsId) document.getElementById(resultsId)?.focus()
          retry()
        }}
      >
        Retry
      </Button>
    </Alert>
  )
}

// An empty response describes the directory only when there is no other page.
// A filtered page still has records, so clearing must keep its cursor.
export function EmptyPage({
  records,
  page,
  next,
  clear,
  title,
  children,
}: {
  records: number
  page: number
  next?: string | null
  clear: () => void
  title: string
  children: ReactNode
}) {
  const hasPages = page > 1 || !!next
  return (
    <Empty className="gap-2 border">
      <EmptyTitle>
        {records ? "No match on this page" : hasPages ? "No records on this page" : title}
      </EmptyTitle>
      {records ? (
        <Button variant="outline" onClick={clear}>
          Clear filter
        </Button>
      ) : (
        <EmptyDescription>
          {hasPages ? "Choose another page to continue." : children}
        </EmptyDescription>
      )}
    </Empty>
  )
}

export function Pages({
  paging,
  next,
  labels,
  resultsId,
  disabled,
}: {
  disabled?: boolean
  resultsId?: string
  labels?: [string, string]
  paging: {
    page: number
    cycle: (next: string) => boolean
    back: () => void
    more: (cursor: string) => void
  }
  next?: string | null
}) {
  if (paging.page === 1 && !next) return null
  const repeated = !!next && paging.cycle(next)
  function move(change: () => void) {
    // Move before the pager disables. A delayed response must never take focus back.
    if (resultsId) document.getElementById(resultsId)?.focus()
    change()
  }
  return (
    <div className="flex items-center flex-wrap gap-2">
      <Button
        variant="outline"
        aria-label={labels?.[0] ?? "Previous results"}
        disabled={disabled || paging.page === 1}
        onClick={() => move(paging.back)}
      >
        {labels?.[0] ?? <ArrowLeft className="rtl:-scale-x-100" />}
      </Button>
      Page {paging.page}
      <Button
        variant="outline"
        aria-label={labels?.[1] ?? "More results"}
        disabled={disabled || !next || repeated}
        onClick={() => next && move(() => paging.more(next))}
      >
        {labels?.[1] ?? <ArrowRight className="rtl:-scale-x-100" />}
      </Button>
      {repeated && <Alert>Repeated page. Return to earlier results.</Alert>}
    </div>
  )
}
