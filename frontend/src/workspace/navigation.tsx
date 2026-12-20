import { Monitor, Moon, Sun } from "lucide-react"
import { ChoiceMenu } from "@/components/controls"
import type { useTabAppearance } from "@/platform/preferences/settings"
import { modes } from "@/domain/preferences"
import signal from "../../../brand/signal.svg"
import type { LucideIcon } from "lucide-react"
import { useLayoutEffect } from "react"
import {
  Sidebar,
  SidebarHeader,
  SidebarContent,
  SidebarGroup,
  SidebarMenu,
  SidebarMenuItem,
  SidebarMenuButton,
  SidebarFooter,
  SidebarTrigger,
  useSidebar,
} from "@/components/ui/sidebar"
const signs = { system: <Monitor />, light: <Sun />, dark: <Moon /> }
function Logo({ home, compact }: { home: () => void; compact: boolean }) {
  return (
    <a
      className="inline-flex min-w-target min-h-target items-center justify-center gap-2 shrink-0 text-foreground"
      href="/"
      onClick={(event) => {
        if (!event.metaKey && !event.ctrlKey && !event.shiftKey) {
          event.preventDefault()
          home()
        }
      }}
      aria-label="PolySia home"
    >
      <img alt="PolySia" className={compact ? "size-7" : "size-8"} src={signal} />
      {!compact && (
        <span aria-hidden className="text-[1.4375rem] font-bold tracking-tight">
          PolySia
        </span>
      )}
    </a>
  )
}

type Link<T> = {
  id: T
  label: string
  group: "Research" | "Simulations" | "Workspace"
  Icon: LucideIcon
}
export function Navigation<T extends string>({
  items,
  home,
  theme,
  route,
  navigate,
}: {
  items: readonly Link<T>[]
  home: T
  theme: ReturnType<typeof useTabAppearance>
  route: T
  navigate: (id: T) => void
}) {
  const { mode, collapsed, setOpenMobile } = useSidebar()
  const mobile = mode === "mobile"

  const location = items.find((item) => item.id === route)!.label
  useLayoutEffect(() => setOpenMobile(false), [route, setOpenMobile])
  const group = (name: Link<T>["group"]) => (
    <SidebarGroup>
      {
        <span
          className={collapsed ? "sr-only" : "text-caption font-medium px-2 text-muted-foreground"}
        >
          {name}
        </span>
      }
      <SidebarMenu aria-label={name}>
        {items
          .filter((item) => item.group === name)
          .map(({ id, label, Icon }) => (
            <SidebarMenuItem key={id}>
              <SidebarMenuButton
                tooltip={label}
                isActive={route === id}
                aria-label={id === "library" ? "Research library" : label}
                onClick={() => {
                  setOpenMobile(false)
                  navigate(id)
                }}
              >
                <Icon aria-hidden />
                {!collapsed && <span>{label}</span>}
              </SidebarMenuButton>
            </SidebarMenuItem>
          ))}
      </SidebarMenu>
    </SidebarGroup>
  )
  const appearance = (
    <ChoiceMenu
      className={
        collapsed || mobile
          ? "justify-center px-0 w-target border-transparent shadow-none [&>span]:hidden [&>svg:last-child]:hidden"
          : "border-transparent w-full shadow-none px-1.5 text-caption"
      }
      label="Appearance for this tab"
      icon={signs[theme.value]}
      options={{ workspace: "Default · " + modes[theme.workspace], ...modes }}
      value={theme.override ?? "workspace"}
      onChange={theme.change}
    />
  )
  return (
    <Sidebar
      location={location}
      header={
        <header>
          <SidebarHeader className={mobile ? "px-3 py-1.5" : "justify-center"}>
            <Logo compact={mobile || collapsed || mode === "rail"} home={() => navigate(home)} />
            {mode !== "wide" && <SidebarTrigger location={location} />}
            {mobile && appearance}
          </SidebarHeader>
        </header>
      }
    >
      <nav aria-label="Workspace" className="flex flex-col gap-5 flex-1">
        <SidebarContent>
          {group("Research")}
          {group("Simulations")}
          {group("Workspace")}
        </SidebarContent>
        <SidebarFooter>
          {mode === "wide" && <SidebarTrigger location={location} />}
          {!mobile && appearance}
        </SidebarFooter>
      </nav>
    </Sidebar>
  )
}
