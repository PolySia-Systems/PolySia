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
import { useSidebar } from "@/components/ui/sidebar"

export function useStarredTraders() {
  return useTabMarks("polysia.discovery.stars", isWalletAddress)
}

export const TabTheme = createContext<ReturnType<typeof useTabAppearance> | null>(null)

export const ToolSlot = createContext<{
  element: HTMLDivElement | null
  attach: (element: HTMLDivElement | null) => void
} | null>(null)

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
  const { mode, focused } = useSidebar()
  return mode === "mobile" || focused ? null : (
    <div className="float-end ms-1 flex items-center mt-1">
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
  children,
  actions,
}: {
  focusSearch?: Ref<() => void>
  heading: ReactNode
  label: string
  placeholder: string
  query: string
  change: (value: string) => void
  matches: number
  children?: ReactNode
  actions?: ReactNode
}) {
  const slot = useContext(ToolSlot)
  const { mode } = useSidebar()
  const header = mode === "mobile" && children && slot?.element
  const [expanded, setExpanded] = useState(false)
  const input = useRef<HTMLInputElement>(null)
  const trigger = useRef<HTMLButtonElement>(null)
  const bar = useRef<HTMLDivElement>(null)
  // Replacing a portal target remounts every open sheet in the toolbar.
  // Move the same host across breakpoints so lookup state and focus survive.
  const [host] = useState(() => {
    const node = document.createElement("div")
    node.className = "contents"
    return node
  })
  useLayoutEffect(() => {
    const parent = header || bar.current
    if (!parent || host.parentNode === parent) return
    if (host.isConnected && parent.moveBefore) parent.moveBefore(host, null)
    else parent.append(host)
  }, [header, host])
  useLayoutEffect(() => () => host.remove(), [host])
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
  // A list with its own heading uses the search band for source navigation.
  // Keep the source picker in the same portal as search across viewport changes.
  const tools = (
    <>
      {!heading && children}
      {children && (
        <Button
          ref={trigger}
          size="icon"
          variant="ghost"
          aria-label={label}
          aria-expanded={show}
          title={label}
          className={header ? undefined : "@min-[47rem]:hidden"}
          onClick={show ? close : open}
        >
          <Search aria-hidden />
        </Button>
      )}
      {actions}
    </>
  )
  return (
    <div
      ref={bar}
      className={
        !heading && header && !show
          ? "flex"
          : "flex flex-wrap items-center border-b gap-1 py-1 mb-1 @min-[64rem]:mb-2 @max-[47rem]:gap-x-0 @max-[47rem]:py-0 " +
            (!heading
              ? "[@media(max-height:47rem)]:@min-[57rem]:mb-0! [@media(max-height:47rem)]:@min-[57rem]:py-0.5"
              : "")
      }
    >
      {heading && (
        <div
          className={
            children
              ? "flex items-center me-3 pe-5 border-e @max-[47rem]:me-1 @max-[47rem]:pe-2 @max-[32rem]:me-auto @max-[32rem]:border-e-0 @max-[32rem]:pe-0"
              : "me-auto"
          }
        >
          {heading}
        </div>
      )}
      {heading && children}
      <div
        className={
          "relative min-w-0 flex-1 @max-[47rem]:max-w-none @max-[47rem]:order-last @max-[47rem]:w-full @max-[47rem]:basis-full " +
          (heading ? "max-w-[19rem] ms-auto " : "max-w-[21rem] me-auto ") +
          (!show && children ? (!heading && header ? "hidden" : "@max-[47rem]:hidden") : "")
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
            className="absolute end-3 top-1/2 -translate-y-1/2 min-w-5 rounded border bg-background text-center text-xs text-muted-foreground pointer-events-none @max-[47rem]:hidden"
          >
            /
          </kbd>
        )}
        <span className="sr-only" role="status">
          {query.trim() && matches + " matches on this page"}
        </span>
      </div>
      {createPortal(tools, host)}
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
  count?: number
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
        <span className="rounded-md bg-muted px-1.5 py-0.5 text-caption font-medium tabular-nums text-muted-foreground">
          {count}
        </span>
      )}
    </div>
  )
}
