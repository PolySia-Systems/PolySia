import * as React from "react"
import { PanelLeft, Menu } from "lucide-react"
import { cn } from "cn"
import { Button, buttonVariants } from "./button"
import {
  Sheet,
  SheetTitle,
  SheetContent,
  SheetHeader,
  SheetDescription,
  SheetTrigger,
} from "./sheet"
import { TooltipProvider, Tooltip, TooltipContent, TooltipTrigger } from "./tooltip"

const railRem = 64
const wideRem = 76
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

function SidebarProvider({ children }: { children: React.ReactNode }) {
  const [mode, setMode] = React.useState<Mode>("bar")
  const [preference, setPreference] = React.useState<boolean>()
  const [room, requestRoom] = React.useState<boolean | "focus">(false)
  const [limited, setLimited] = React.useState(false)
  const collapsed = preference ?? (room && limited)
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
      setLimited(width < 99)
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
    observer.observe(root)
    observer.observe(unit.current!)
    observer.observe(content)
    update()
    return () => {
      observer.disconnect()
      visibility.disconnect()
      root.removeEventListener("focusin", trackFocus)
      root.removeEventListener("focusout", trackFocus)
    }
  }, [])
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
          data-table-focus={value.focused || undefined}
          className="group/workspace relative grid min-h-svh w-full grid-cols-[auto_minmax(0,1fr)] grid-rows-[auto_1fr] items-start"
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
  const bar = mode === "bar"
  const overlay = mode !== "wide"
  return (
    <Sheet open={overlay && open} onOpenChange={setOpen}>
      {header}
      {/* The trigger belongs to Workspace navigation and aligns with the brand.
          Keep the rail sticky without covering a scrolled table or its headings. */}
      <nav
        aria-label="Workspace"
        data-slot="sidebar"
        data-state={collapsed ? "collapsed" : "expanded"}
        className={cn(
          "group/sidebar z-10 col-start-1 row-start-1",
          bar
            ? "absolute start-0 top-0"
            : "pointer-events-none sticky top-0 row-span-2 flex h-svh flex-col",
          !bar && (mode === "rail" || collapsed ? "w-rail" : "w-sidebar")
        )}
      >
        <div className="pointer-events-auto flex h-masthead w-[calc(var(--rail)-1rem)] shrink-0 items-center justify-start ps-1 border-b bg-sidebar">
          <SidebarTrigger location={location} />
        </div>
        {!bar && !open && (
          <div className="pointer-events-auto flex min-h-0 flex-1 flex-col overflow-y-auto overscroll-contain border-e bg-sidebar px-2.5 py-3.5 [scrollbar-width:thin] motion-safe:transition-colors">
            {children}
          </div>
        )}
      </nav>
      {overlay && (
        <SheetContent data-workspace-menu side="left" className="w-72 max-w-full">
          <SheetHeader>
            <SheetTitle>Menu</SheetTitle>
            <SheetDescription>Workspace · {location}</SheetDescription>
          </SheetHeader>
          <nav aria-label="Workspace">{children}</nav>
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
            data-navigation-trigger
            className="text-foreground aria-expanded:bg-transparent aria-expanded:hover:bg-control [&_svg]:size-[1.1875rem]"
            variant="ghost"
            size="icon"
            aria-label={"Workspace menu · " + location}
          />
        }
      >
        {mode === "bar" ? <Menu aria-hidden /> : <PanelLeft aria-hidden />}
      </SheetTrigger>
    )
  return (
    <Button
      variant="ghost"
      size="icon"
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
function SidebarHeader({ className, ...props }: React.ComponentProps<"header">) {
  return (
    <header
      data-slot="sidebar-header"
      data-sidebar="header"
      className={cn(
        "col-span-full row-start-1 flex min-h-masthead min-w-0 flex-wrap items-center gap-1 border-b bg-sidebar",
        className
      )}
      {...props}
    />
  )
}

function SidebarContent({ className, ...props }: React.ComponentProps<"div">) {
  return (
    <div
      data-slot="sidebar-content"
      data-sidebar="content"
      className={cn("flex flex-1 flex-col gap-4 [@media(max-height:47rem)]:gap-2.5", className)}
      {...props}
    />
  )
}

function SidebarGroup({ className, ...props }: React.ComponentProps<"div">) {
  return (
    <div
      data-slot="sidebar-group"
      data-sidebar="group"
      className={cn("flex flex-col gap-1", className)}
      {...props}
    />
  )
}

function SidebarMenu({ className, ...props }: React.ComponentProps<"ul">) {
  return (
    <ul
      data-slot="sidebar-menu"
      data-sidebar="menu"
      className={cn("flex flex-col gap-0.5", className)}
      {...props}
    />
  )
}

function SidebarMenuItem({ className, ...props }: React.ComponentProps<"li">) {
  return (
    <li
      data-slot="sidebar-menu-item"
      data-sidebar="menu-item"
      className={cn("group/menu-item relative", className)}
      {...props}
    />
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
      className={cn(
        buttonVariants({ variant: "ghost", size: collapsed ? "icon" : "default" }),
        "gap-2.5 rounded-panel [&_svg:not([class*='size-'])]:size-[1.1875rem] text-muted-foreground data-[active=true]:font-semibold data-[active=true]:text-nav-current data-[active=true]:bg-sidebar-active forced-colors:data-[active=true]:outline-2",
        collapsed
          ? "mx-auto flex w-full"
          : "w-full justify-start px-2.5 text-start @max-[12rem]:px-1 @max-[12rem]:[&_svg]:hidden"
      )}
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
export {
  SidebarProvider,
  Sidebar,
  SidebarHeader,
  SidebarContent,
  SidebarGroup,
  SidebarMenu,
  SidebarMenuItem,
  SidebarMenuLink,
  useSidebar,
}
