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
import { createPortal, flushSync } from "react-dom"
import { Moon, Search, Sun, X } from "lucide-react"
import { useTabMarks } from "@/platform/preferences/tab-marks"
import { isWalletAddress } from "@/domain/wallet"
import { Input } from "@/components/ui/input"
import { Button } from "@/components/ui/button"
import type { useTabAppearance } from "@/platform/preferences/settings"

export function useStarredTraders() {
  const [marks, toggle] = useTabMarks("polysia.discovery.stars", isWalletAddress)
  // Public labels improve tab search. Only addresses go to session storage.
  const [names, remember] = useState<ReadonlyMap<string, string>>(() => new Map())
  function star(address: string, label?: string) {
    if (!isWalletAddress(address)) return
    const next = new Map(names)
    if (!marks.has(address) && label) next.set(address, label)
    else next.delete(address)
    remember(next)
    toggle(address)
  }
  return [marks, star, names] as const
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
      className="hit relative text-muted-foreground hover:text-primary"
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

// Keep a single field mounted as the header reflows. Its query and keyboard
// handling still belong to the visible list, never to the navigation shell.
export const PageToolsSlot = createContext<{
  rail?: HTMLDivElement | null
  setRail?: (node: HTMLDivElement | null) => void
  toolbar: HTMLDivElement | null
  setToolbar?: (node: HTMLDivElement | null) => void
}>({ toolbar: null })

export function QuickAccess({ children }: { children: ReactNode }) {
  const { rail } = useContext(PageToolsSlot)
  return rail
    ? createPortal(
        <div role="group" aria-label="Quick access">
          {children}
        </div>,
        rail
      )
    : null
}
// Filtering never issues a lookup. Keep the query together with the list it describes.
export function matchesList(query: string, ...parts: (string | null | undefined)[]) {
  const term = query.trim().toLowerCase()
  return !term || parts.some((part) => part?.toLowerCase().includes(term))
}

export function PageTools({
  text,
  heading,
  focusSearch,
  label,
  placeholder,
  query,
  change,
  matches,
  source,
  actions,
  end,
}: {
  focusSearch?: Ref<() => void>
  heading: ReactNode
  text: {
    warning: string
    clear: () => void
    field: (update: (value: string) => void) => {
      onPaste: React.ClipboardEventHandler<HTMLInputElement>
      onChange: React.ChangeEventHandler<HTMLInputElement>
    }
  }
  label: string
  placeholder: string
  query: string
  change: (value: string) => void
  matches: number
  source?: (showLabels: boolean) => ReactNode
  actions?: ReactNode
  end?: ReactNode
}) {
  const { toolbar } = useContext(PageToolsSlot)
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
      if (
        previous.search !== next.search &&
        (active === trigger.current || active === input.current)
      )
        transfer.current = "search"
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
      // Browsers can defer blur until a frame after the focused field is hidden.
      // A hidden search control is not an unrelated focus target.
      const active = document.activeElement
      if (
        active !== document.body &&
        !(group === "search" && active === input.current && !input.current?.getClientRects().length)
      )
        return
      const target =
        group === "search"
          ? input.current?.getClientRects().length
            ? input.current
            : trigger.current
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
      text.clear()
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
        !(input.current || trigger.current) ||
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
      data-page-heading=""
      ref={bar}
      className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1 py-2 @min-[59rem]:py-4 [@media(max-height:47rem)]:py-2"
    >
      {/* The existing container queries publish their fit before focus moves. */}
      <span
        ref={probe}
        data-filter-probe=""
        aria-hidden
        className="absolute pointer-events-none size-0 @min-[53rem]:w-px @min-[59rem]:h-px"
      />
      {heading && (
        <div
          className={
            source ? "flex items-center me-2 @max-[53rem]:me-1 @max-[32rem]:me-auto" : "me-auto"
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
      {actions && (
        <div className="pageActions flex min-w-0 flex-wrap items-center gap-2 ms-auto">
          {actions}
        </div>
      )}
      {end}
      {toolbar &&
        createPortal(
          <>
            <div id="searchBox" hidden={collapsed} className="relative isolate min-w-0">
              <Search aria-hidden className="size-4 text-muted-foreground pointer-events-none" />
              <Input
                ref={input}
                type="text"
                inputMode="search"
                autoComplete="off"
                spellCheck={false}
                name="list-filter"
                value={query}
                onFocus={() => setExpanded(true)}
                {...text.field(change)}
                onKeyDown={(e) => {
                  if (e.key === "Escape" && !e.nativeEvent.isComposing) {
                    e.preventDefault()
                    close()
                  }
                }}
                aria-label={label}
                aria-keyshortcuts="/"
                placeholder={placeholder}
                className="w-full ps-9 pe-11 md:text-caption font-[450] text-foreground bg-transparent border-transparent shadow-none focus-visible:border-transparent focus-visible:ring-0 forced-colors:focus-visible:outline-2 @max-[18rem]:ps-2 @max-[18rem]:text-caption"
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
                  className="absolute end-3 top-1/2 -translate-y-1/2 min-w-5 rounded border border-divider bg-surface text-center text-xs text-muted-foreground pointer-events-none @max-[53rem]:hidden"
                >
                  /
                </kbd>
              )}
              <span className="sr-only" role="status">
                {query.trim() && matches + " matches on this page"}
              </span>
            </div>
            {!!text.warning && (
              <span role="alert" className="basis-full order-last text-caption text-destructive">
                {text.warning}
              </span>
            )}
            {collapsed && (
              <Button
                ref={trigger}
                className="hit ms-auto"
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
          </>,
          toolbar
        )}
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
    <div className="flex min-w-0 flex-wrap items-center gap-2.5 @max-[25rem]:gap-1">
      <h1
        id={id}
        ref={headingRef}
        tabIndex={-1}
        className="text-page-heading leading-tight focus-visible:outline-transparent focus-visible:underline focus-visible:decoration-primary focus-visible:decoration-2 focus-visible:underline-offset-[.2em] forced-colors:focus-visible:outline-current wrap-anywhere @max-[47rem]:text-xl @max-[47rem]:leading-tight @max-[22rem]:text-lg @max-[21rem]:text-base"
      >
        {title}
      </h1>
      {count !== undefined && (
        <span
          aria-hidden={count === null || undefined}
          className={
            "min-w-[4ch] rounded-md bg-control px-1.5 py-0.5 text-center text-xs font-medium tabular-nums text-muted-foreground " +
            (count === null ? "invisible" : "")
          }
        >
          {count ?? "00"}
        </span>
      )}
    </div>
  )
}
