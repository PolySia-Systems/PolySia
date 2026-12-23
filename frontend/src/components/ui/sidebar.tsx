import * as React from "react"
import { PanelLeftClose, PanelLeftOpen, Menu } from "lucide-react"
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

type Mode = "mobile" | "rail" | "wide"
type SidebarContextProps = {
  mode: Mode
  collapsed: boolean
  openMobile: boolean
  setOpenMobile: (open: boolean) => void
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
  const [mode, setMode] = React.useState<Mode>("mobile")
  const [preference, setCollapsed] = React.useState<boolean>()
  const [room, requestRoom] = React.useState<boolean | "focus">(false)
  const [limited, setLimited] = React.useState(false)
  const collapsed = preference ?? (room && limited)
  const [openMobile, setOpenMobile] = React.useState(false)
  const ref = React.useRef<HTMLDivElement>(null)
  React.useLayoutEffect(() => {
    const root = ref.current!
    function update() {
      const width =
        root.clientWidth / parseFloat(getComputedStyle(document.documentElement).fontSize)
      const next = width >= 76 ? "wide" : width >= 64 ? "rail" : "mobile"
      setMode(next)
      setLimited(width < 99)
      if (next === "wide") setOpenMobile(false)
    }
    const observer = new ResizeObserver(update)
    observer.observe(root)
    update()
    return () => observer.disconnect()
  }, [])
  const value = {
    mode,
    collapsed: mode === "wide" ? collapsed : mode === "rail" && !openMobile,
    openMobile,
    setOpenMobile,
    toggleSidebar: () => setCollapsed(!collapsed),
    requestRoom,
    focused: room === "focus" && mode !== "mobile",
  }
  return (
    <SidebarContext value={value}>
      <TooltipProvider>
        <div
          ref={ref}
          data-slot="sidebar-wrapper"
          data-table-focus={value.focused || undefined}
          className="group/workspace flex min-h-svh w-full flex-wrap content-start items-start"
        >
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
  const { mode, collapsed, openMobile, setOpenMobile, focused } = useSidebar()
  if (focused) return null
  const mobile = mode === "mobile"
  const overlay = mode !== "wide"
  return (
    <Sheet open={overlay && openMobile} onOpenChange={setOpenMobile}>
      <div
        data-slot="sidebar"
        data-state={collapsed ? "collapsed" : "expanded"}
        className={cn(
          "group/sidebar bg-sidebar motion-safe:transition-colors border-e shrink-0 sticky top-0 h-svh overflow-y-auto flex flex-col gap-3 p-3",
          mobile
            ? "static border-e-0 border-b w-full h-auto p-0"
            : mode === "rail" || collapsed
              ? "w-[4.625rem] px-3"
              : "w-[13.25rem]"
        )}
      >
        {header}
        {!mobile && !(overlay && openMobile) && children}
      </div>
      {overlay && (
        <SheetContent side="left" className="w-72 max-w-full">
          <SheetHeader>
            <SheetTitle>Menu</SheetTitle>
            <SheetDescription>Workspace · {location}</SheetDescription>
          </SheetHeader>
          {children}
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
        render={<Button variant="ghost" size="icon" aria-label={"Workspace menu · " + location} />}
      >
        {mode === "mobile" ? <Menu aria-hidden /> : <PanelLeftOpen aria-hidden />}
      </SheetTrigger>
    )
  return (
    <Button
      variant="ghost"
      size="icon"
      title={collapsed ? "Expand navigation" : "Collapse navigation"}
      className={cn("text-muted-foreground", collapsed ? "self-center" : "absolute top-3 end-3")}
      aria-expanded={!collapsed}
      aria-label={collapsed ? "Expand navigation" : "Collapse navigation"}
      onClick={toggleSidebar}
    >
      {collapsed ? <PanelLeftOpen /> : <PanelLeftClose />}
    </Button>
  )
}
function SidebarHeader({ className, ...props }: React.ComponentProps<"div">) {
  return (
    <div
      data-slot="sidebar-header"
      data-sidebar="header"
      className={cn("flex items-center justify-between gap-1 flex-wrap", className)}
      {...props}
    />
  )
}

function SidebarContent({ className, ...props }: React.ComponentProps<"div">) {
  return (
    <div
      data-slot="sidebar-content"
      data-sidebar="content"
      className={cn("flex flex-col gap-6", className)}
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
        "w-full gap-3 [&_svg:not([class*='size-'])]:size-5 text-foreground data-[active=true]:font-semibold data-[active=true]:text-nav-current data-[active=true]:bg-sidebar-active data-[active=true]:shadow-current",
        !collapsed && "justify-start px-2 text-start"
      )}
      {...props}
    >
      {children}
    </a>
  )
  if (!collapsed) return control
  return (
    <Tooltip>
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
  SidebarTrigger,
  useSidebar,
}
