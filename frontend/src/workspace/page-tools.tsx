import {
  createContext,
  useContext,
  useEffect,
  useLayoutEffect,
  useRef,
  useImperativeHandle,
  useState,
  type ReactNode,
  type Ref,
} from "react"
import { flushSync } from "react-dom"
import { Moon, Search, Sun, X } from "lucide-react"
import { useTabMarks } from "@/platform/preferences/tab-marks"
export { approvalReference } from "@/platform/preferences/approval-reference"
import { isWalletAddress } from "@/domain/wallet"
import { Input } from "@/components/ui/input"
import { Button } from "@/components/ui/button"
import type { useTabAppearance } from "@/platform/preferences/settings"
import { useSidebar } from "@/components/ui/sidebar"

export function useStarredTraders() {
  return useTabMarks("polysia.discovery.stars", isWalletAddress)
}

export const TabTheme = createContext<ReturnType<typeof useTabAppearance> | null>(null)

export function ThemeSwitch() {
  const theme = useContext(TabTheme)
  const [switching, setSwitching] = useState(false)
  useEffect(() => {
    if (!switching) return
    const end = window.setTimeout(() => setSwitching(false), 210)
    return () => window.clearTimeout(end)
  }, [switching, theme?.shown])
  if (!theme) return null
  const light = theme.shown === "dark"
  const title = light ? "Switch to light mode" : "Switch to dark mode"
  return (
    <Button
      size="icon"
      variant="ghost"
      title={title}
      aria-label={title}
      data-switching-appearance={switching || undefined}
      onClick={() => {
        setSwitching(true)
        theme.change(light ? "light" : "dark")
      }}
      className="relative text-muted-foreground hover:text-primary"
    >
      <Sun
        aria-hidden
        className="absolute size-[1.125rem] scale-0 -rotate-90 dark:scale-100 dark:rotate-0 motion-safe:transition-transform duration-200"
      />
      <Moon
        aria-hidden
        className="absolute size-[1.125rem] scale-100 rotate-0 dark:scale-0 dark:rotate-90 motion-safe:transition-transform duration-200"
      />
    </Button>
  )
}

// The workspace owns appearance even if the current feature fails to load.
export function PageAppearance() {
  const { focused } = useSidebar()
  return focused ? null : (
    <div className="float-end ms-1 flex items-center mt-1 @max-[14rem]:float-none @max-[14rem]:w-fit @max-[14rem]:ms-auto">
      <span aria-hidden className="mx-1 h-5 border-s" />
      <ThemeSwitch />
    </div>
  )
}

// Filtering never issues a lookup. Keep the query together with the list it describes.
export function matchesList(query: string, ...parts: (string | null | undefined)[]) {
  const term = query.trim().toLowerCase()
  return !term || parts.some((part) => part?.toLowerCase().includes(term))
}

export function PageTools({
  heading,
  focusSearch,
  label,
  placeholder,
  query,
  change,
  matches,
  source,
  actions,
}: {
  focusSearch?: Ref<() => void>
  heading: ReactNode
  label: string
  placeholder: string
  query: string
  change: (value: string) => void
  matches: number
  source?: (showLabels: boolean) => ReactNode
  actions?: ReactNode
}) {
  const [expanded, setExpanded] = useState(false)
  const input = useRef<HTMLInputElement>(null)
  const trigger = useRef<HTMLButtonElement>(null)
  const bar = useRef<HTMLDivElement>(null)
  const probe = useRef<HTMLSpanElement>(null)
  const sourceControls = useRef<HTMLDivElement>(null)
  const transfer = useRef<"search" | "source" | null>(null)
  const [fit, setFit] = useState({ search: true, source: true })
  useLayoutEffect(() => {
    const marker = probe.current!
    let previous = { search: true, source: true }
    const measure = () => {
      if (!marker.getClientRects().length) return
      const { width, height } = marker.getBoundingClientRect()
      const next = { search: width > 0, source: height > 0 }
      if (previous.search === next.search && previous.source === next.source) return
      const active = document.activeElement
      const controls = sourceControls.current
      const popup = controls?.querySelector('[aria-expanded="true"]')?.getAttribute("aria-controls")
      if (previous.search !== next.search && active === trigger.current) transfer.current = "search"
      else if (
        previous.source !== next.source &&
        (controls?.contains(active) || (popup && document.getElementById(popup)?.contains(active)))
      )
        transfer.current = "source"
      previous = next
      setFit(next)
    }
    const observer = new ResizeObserver(measure)
    observer.observe(marker)
    measure()
    return () => observer.disconnect()
  }, [])
  useLayoutEffect(() => {
    const group = transfer.current
    transfer.current = null
    if (!group) return
    const frame = requestAnimationFrame(() => {
      if (document.activeElement !== document.body) return
      const target =
        group === "search"
          ? input.current
          : sourceControls.current?.querySelector<HTMLElement>(
              '[aria-pressed="true"], [role=combobox]'
            )
      if (target?.getClientRects().length && !target.closest('[inert],[aria-hidden="true"]'))
        target.focus()
    })
    return () => cancelAnimationFrame(frame)
  }, [fit])
  const open = () => {
    flushSync(() => setExpanded(true))
    input.current?.focus()
  }
  useImperativeHandle(focusSearch, () => open, [])
  const close = () => {
    // Resolve the visible target now. A later frame can steal the user's next keystroke.
    flushSync(() => {
      change("")
      setExpanded(false)
    })
    const field = input.current
    if (field?.getClientRects().length) field.focus()
    else trigger.current?.focus()
  }
  useEffect(() => {
    function focusFilter(event: KeyboardEvent) {
      if (
        event.defaultPrevented ||
        event.isComposing ||
        event.key !== "/" ||
        event.altKey ||
        event.ctrlKey ||
        event.metaKey ||
        event.shiftKey ||
        !bar.current?.getClientRects().length ||
        (event.target instanceof HTMLElement &&
          (event.target.isContentEditable ||
            event.target.closest("input,textarea,select,[role=textbox]"))) ||
        document.querySelector(
          "[role=dialog]:not([data-closed]),[aria-expanded=true][aria-haspopup]"
        )
      )
        return
      event.preventDefault()
      event.stopPropagation()
      open()
    }
    window.addEventListener("keydown", focusFilter, true)
    return () => window.removeEventListener("keydown", focusFilter, true)
  }, [])
  const show = expanded || !!query
  const collapsed = !!source && !fit.search && !show
  return (
    <div
      ref={bar}
      className={
        "flex flex-wrap items-center border-b gap-1 py-1 mb-1 @min-[64rem]:mb-2 @max-[53rem]:gap-x-0 @max-[53rem]:py-0 " +
        (!heading
          ? "[@media(max-height:47rem)]:@min-[57rem]:mb-0! [@media(max-height:47rem)]:@min-[57rem]:py-0.5"
          : "")
      }
    >
      {/* The existing container queries publish their fit before focus moves. */}
      <span
        ref={probe}
        aria-hidden
        className="absolute pointer-events-none size-0 @min-[53rem]:w-px @min-[59rem]:h-px"
      />
      {heading && (
        <div
          className={
            source
              ? "flex items-center me-3 pe-5 border-e @max-[53rem]:me-1 @max-[53rem]:pe-2 @max-[32rem]:me-auto @max-[32rem]:border-e-0 @max-[32rem]:pe-0"
              : "me-auto"
          }
        >
          {heading}
        </div>
      )}
      {source && (
        <div ref={sourceControls} className="contents">
          {source(fit.source)}
        </div>
      )}
      <div
        hidden={collapsed}
        className={
          "relative min-w-[min(100%,10rem)] flex-1 @max-[53rem]:max-w-none @max-[53rem]:order-last @max-[53rem]:w-full @max-[53rem]:basis-full " +
          (heading ? "max-w-[19rem] ms-auto" : "max-w-[21rem] me-auto")
        }
      >
        <Search
          aria-hidden
          className="size-4 absolute top-1/2 -translate-y-1/2 start-3 text-muted-foreground pointer-events-none"
        />
        <Input
          ref={input}
          type="text"
          inputMode="search"
          autoComplete="off"
          spellCheck={false}
          name="list-filter"
          value={query}
          onFocus={() => setExpanded(true)}
          onChange={(e) => change(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Escape" && !e.nativeEvent.isComposing) {
              e.preventDefault()
              close()
            }
          }}
          aria-label={label}
          aria-keyshortcuts="/"
          placeholder={placeholder}
          className="w-full ps-9 pe-11 md:text-compact bg-surface border-border shadow-none hover:border-input focus-visible:bg-background"
        />
        {show ? (
          <Button
            type="button"
            aria-label="Clear search"
            variant="ghost"
            size="icon"
            onClick={close}
            className="absolute end-0 inset-y-0 my-auto"
          >
            <X aria-hidden />
          </Button>
        ) : (
          <kbd
            aria-hidden
            className="absolute end-3 top-1/2 -translate-y-1/2 min-w-5 rounded border bg-background text-center text-xs text-muted-foreground pointer-events-none @max-[53rem]:hidden"
          >
            /
          </kbd>
        )}
        <span className="sr-only" role="status">
          {query.trim() && matches + " matches on this page"}
        </span>
      </div>
      {collapsed && (
        <Button
          ref={trigger}
          size="icon"
          variant="ghost"
          aria-label={label}
          aria-expanded={false}
          title={label}
          onClick={open}
        >
          <Search aria-hidden />
        </Button>
      )}
      {actions}
    </div>
  )
}

export function PageHeading({
  title,
  count,
  id,
  headingRef,
}: {
  title: string
  count?: number | null
  id?: string
  headingRef?: Ref<HTMLHeadingElement>
}) {
  return (
    <div className="flex items-center gap-2.5 @max-[25rem]:gap-1">
      <h1
        id={id}
        ref={headingRef}
        tabIndex={-1}
        className="text-page-heading font-semibold leading-tight tracking-[-.038em] @max-[47rem]:text-xl @max-[47rem]:leading-tight @max-[22rem]:text-lg @max-[21rem]:text-base"
      >
        {title}
      </h1>
      {count !== undefined && (
        <span
          aria-hidden={count === null || undefined}
          className={
            "min-w-[4ch] rounded-md bg-muted px-1.5 py-0.5 text-center text-caption font-medium tabular-nums text-muted-foreground " +
            (count === null ? "invisible" : "")
          }
        >
          {count ?? "00"}
        </span>
      )}
    </div>
  )
}
