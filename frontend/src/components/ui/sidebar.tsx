import * as React from "react"
import { TableSpacing } from "./table"
import { PanelLeft } from "lucide-react"
import { Button } from "./button"
import {
  Sheet,
  SheetTitle,
  SheetContent,
  SheetHeader,
  SheetDescription,
  SheetTrigger,
} from "./sheet"
import { TooltipProvider, Tooltip, TooltipContent, TooltipTrigger } from "./tooltip"

const tabletRem = 740.5 / 16
const railRem = 921 / 16
const wideRem = 1101 / 16
type Mode = "bar" | "rail" | "wide"
type SidebarContextProps = {
  mode: Mode
  collapsed: boolean
  open: boolean
  setOpen: (open: boolean) => void
  toggleSidebar: () => void
  requestRoom: (needed: boolean | "focus") => void
  focused: boolean
}

const SidebarContext = React.createContext<SidebarContextProps | null>(null)

function useSidebar() {
  const context = React.useContext(SidebarContext)
  if (!context) {
    throw new Error("useSidebar must be used within a SidebarProvider.")
  }

  return context
}

// Let a wide table borrow space only until a user chooses the rail state.
export function useTableRoom(needed: boolean | "focus") {
  const { requestRoom } = useSidebar()
  React.useLayoutEffect(() => {
    if (!needed) return
    requestRoom(needed)
    return () => requestRoom(false)
  }, [needed, requestRoom])
}

function SidebarProvider({
  children,
  research = false,
}: {
  children: React.ReactNode
  research?: boolean
}) {
  const spacing = React.useContext(TableSpacing)
  const [tight, setTight] = React.useState(false)
  const compact = spacing === "compact" || (spacing === "auto" && tight)
  const [tablet, setTablet] = React.useState(false)
  const [mode, setMode] = React.useState<Mode>("bar")
  const [preference, setPreference] = React.useState<boolean>()
  const [room, requestRoom] = React.useState<boolean | "focus">(false)
  const [limited, setLimited] = React.useState(false)
  const collapsed = preference ?? limited
  const [open, setOpen] = React.useState(false)
  const ref = React.useRef<HTMLDivElement>(null)
  const unit = React.useRef<HTMLSpanElement>(null)
  const pending = React.useRef<string | null>(null)
  React.useLayoutEffect(() => {
    const root = ref.current!
    const content = root.querySelector<HTMLElement>("#workspace")!
    const isPageControl = (element: Element) =>
      element !== content && (content.contains(element) || !!element.closest("[data-page-tools]"))
    let previous: Mode = "bar"
    let dimensions: { width: number; rem: number } | undefined
    // ResizeObserver runs before the new intersections are delivered. Restore
    // focus visibility only if the reader hadn't already scrolled away.
    let offscreen: Element | null = null
    const visibility = new IntersectionObserver((entries) => {
      for (const entry of entries) {
        if (entry.target === document.activeElement)
          offscreen = entry.intersectionRect.height > 0 ? null : entry.target
      }
    })
    function trackFocus() {
      visibility.disconnect()
      offscreen = null
      const active = document.activeElement
      if (active && isPageControl(active)) visibility.observe(active)
    }
    root.addEventListener("focusin", trackFocus)
    root.addEventListener("focusout", trackFocus)
    trackFocus()
    function update() {
      const rem = unit.current!.getBoundingClientRect().width
      const width = root.clientWidth / rem
      setTablet(width >= tabletRem && width < railRem)
      const next = width >= wideRem ? "wide" : width >= railRem ? "rail" : "bar"
      const active = document.activeElement
      if (previous !== next) {
        // Capture the destination while its original tree still owns focus.
        const link = active?.closest<HTMLElement>("[data-destination]")
        if (link?.dataset.destination) pending.current = link.dataset.destination
        else if (active?.closest("[data-navigation-trigger], [data-workspace-menu]"))
          pending.current = ""
        previous = next
        setMode(next)
        if (next === "wide") setOpen(false)
      }
      setTight(
        width < tabletRem ? innerHeight < 680 : innerHeight < 845 || content.clientWidth < 1140
      )
      setLimited((research && width < 84.375) || (Boolean(room) && width < 87.5))
      // Larger text can move a focused receipt below the viewport even
      // when the available width in pixels has not changed.
      const before = dimensions
      dimensions = { width: content.clientWidth, rem }
      if (
        !before ||
        (before.width === dimensions.width && before.rem === rem) ||
        !(active instanceof HTMLElement) ||
        active === content ||
        active === offscreen ||
        !isPageControl(active) ||
        !active.getClientRects().length
      )
        return
      const { top, bottom, height } = active.getBoundingClientRect()
      if (
        top >= window.innerHeight ||
        bottom <= 0 ||
        (height <= window.innerHeight && (top < 0 || bottom > window.innerHeight))
      )
        active.scrollIntoView({ block: height > window.innerHeight ? "start" : "nearest" })
    }
    const observer = new ResizeObserver(update)
    window.addEventListener("resize", update)
    observer.observe(root)
    observer.observe(unit.current!)
    observer.observe(content)
    update()
    return () => {
      window.removeEventListener("resize", update)
      observer.disconnect()
      visibility.disconnect()
      root.removeEventListener("focusin", trackFocus)
      root.removeEventListener("focusout", trackFocus)
    }
  }, [room, research])
  React.useLayoutEffect(() => {
    const destination = pending.current
    pending.current = null
    if (destination === null) return
    // The dialog releases inertness when its focus scope finishes closing.
    const frame = requestAnimationFrame(() => {
      const active = document.activeElement
      if (active !== document.body && !active?.closest("[data-navigation-trigger]")) return
      const root = ref.current!
      const links = Array.from(root.querySelectorAll<HTMLAnchorElement>("[data-destination]"))
      const link = links.find((item) => item.dataset.destination === destination)
      const trigger = root.querySelector<HTMLElement>("[data-navigation-trigger]")
      const target = link ?? trigger
      if (target?.getClientRects().length && !target.closest('[inert],[aria-hidden="true"]'))
        target.focus()
    })
    return () => cancelAnimationFrame(frame)
  }, [mode])
  const value = {
    mode,
    collapsed: mode === "wide" ? collapsed : mode === "rail" && !open,
    open,
    setOpen,
    toggleSidebar: () => setPreference(!collapsed),
    requestRoom,
    focused: room === "focus",
  }
  return (
    <SidebarContext value={value}>
      <TooltipProvider>
        <div
          ref={ref}
          data-slot="sidebar-wrapper"
          data-navigation={mode}
          data-tablet={tablet || undefined}
          data-table-focus={value.focused || undefined}
          id="shell"
          data-density={spacing}
          className={
            "group/workspace" + (compact ? " compact" : "") + (value.collapsed ? "" : " open")
          }
        >
          <span ref={unit} aria-hidden className="absolute w-[1rem] h-0 pointer-events-none" />
          {children}
        </div>
      </TooltipProvider>
    </SidebarContext>
  )
}

function Sidebar({
  children,
  header,
  location,
}: {
  children: React.ReactNode
  header: React.ReactNode
  location: string
}) {
  const { mode, collapsed, open, setOpen, focused } = useSidebar()
  if (focused) return null
  return (
    <Sheet open={mode !== "wide" && open} onOpenChange={setOpen}>
      {header}
      {mode !== "bar" && (
        <nav
          aria-label="Workspace"
          data-slot="sidebar"
          id="rail"
          data-state={collapsed ? "collapsed" : "expanded"}
        >
          {!open && children}
        </nav>
      )}
      {mode !== "wide" && (
        <SheetContent data-workspace-menu side="left" className="w-72 max-w-full">
          <SheetHeader>
            <SheetTitle>Menu</SheetTitle>
            <SheetDescription>Workspace · {location}</SheetDescription>
          </SheetHeader>
          <nav aria-label="Workspace" className="railDrawer">
            {/* A closing sheet stays mounted for its transition. The rail owns
                the shortcut portal again as soon as the menu closes. */}
            {open && children}
          </nav>
        </SheetContent>
      )}
    </Sheet>
  )
}

function SidebarTrigger({ location }: { location: string }) {
  const { mode, collapsed, toggleSidebar } = useSidebar()
  if (mode !== "wide")
    return (
      <SheetTrigger
        render={
          <Button
            id="panel"
            data-navigation-trigger
            className="text-foreground aria-expanded:bg-transparent aria-expanded:hover:bg-control [&_svg]:size-[1.1875rem]"
            variant="ghost"
            size="icon"
            aria-label={"Workspace menu · " + location}
          />
        }
      >
        <PanelLeft aria-hidden />
      </SheetTrigger>
    )
  return (
    <Button
      variant="ghost"
      size="icon"
      id="panel"
      data-navigation-trigger
      title={collapsed ? "Expand navigation" : "Collapse navigation"}
      className="text-foreground aria-expanded:bg-transparent aria-expanded:hover:bg-control [&_svg]:size-[1.1875rem]"
      aria-expanded={!collapsed}
      aria-label={collapsed ? "Expand navigation" : "Collapse navigation"}
      onClick={toggleSidebar}
    >
      <PanelLeft aria-hidden />
    </Button>
  )
}
function SidebarMenuLink({
  isActive,
  tooltip,
  children,
  ...props
}: React.ComponentProps<"a"> & { href: string; isActive: boolean; tooltip: string }) {
  const { collapsed } = useSidebar()
  const control = (
    <a
      data-sidebar="menu-link"
      data-active={isActive}
      aria-current={isActive ? "page" : undefined}
      className={isActive ? "nav current" : "nav"}
      {...props}
    >
      {children}
    </a>
  )
  return (
    <Tooltip disabled={!collapsed}>
      <TooltipTrigger render={control} />
      <TooltipContent side="right">{tooltip}</TooltipContent>
    </Tooltip>
  )
}
export { SidebarProvider, Sidebar, SidebarTrigger, SidebarMenuLink, useSidebar }
