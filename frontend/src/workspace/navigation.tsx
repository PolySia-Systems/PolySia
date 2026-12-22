import { buttonVariants } from "@/components/ui/button"
import { Monitor, Moon, Sun } from "lucide-react"
import { ChoiceMenu } from "@/components/controls"
import type { useTabAppearance } from "@/platform/preferences/settings"
import { modes } from "@/domain/preferences"
import signal from "../../../brand/signal.svg"
import type { LucideIcon } from "lucide-react"
import { useLayoutEffect, type MouseEvent } from "react"
import {
  Sidebar,
  SidebarHeader,
  SidebarContent,
  SidebarGroup,
  SidebarMenu,
  SidebarMenuItem,
  SidebarMenuLink,
  SidebarFooter,
  SidebarTrigger,
  useSidebar,
} from "@/components/ui/sidebar"
const signs = { system: <Monitor />, light: <Sun />, dark: <Moon /> }
function follow(event: MouseEvent<HTMLAnchorElement>, navigate: () => void) {
  if (
    event.defaultPrevented ||
    event.button !== 0 ||
    event.metaKey ||
    event.ctrlKey ||
    event.shiftKey ||
    event.altKey
  )
    return
  event.preventDefault()
  navigate()
}
export function destinationLink(href: string, id: string, navigate: () => void) {
  return {
    id,
    href,
    className: buttonVariants({ variant: "outline" }),
    onClick: (event: MouseEvent<HTMLAnchorElement>) => follow(event, navigate),
  }
}
export type VisitLink = ReturnType<typeof destinationLink>

function Logo({ home, compact }: { home: () => void; compact: boolean }) {
  return (
    <a
      className="inline-flex min-w-target min-h-target items-center justify-center gap-2 shrink-0 text-foreground"
      href="/"
      onClick={(event) => follow(event, home)}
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
  href,
  home,
  theme,
  route,
  navigate,
}: {
  items: readonly Link<T>[]
  href: (id: T) => string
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
              <SidebarMenuLink
                tooltip={label}
                isActive={route === id}
                aria-label={id === "library" ? "Research library" : label}
                href={href(id)}
                onClick={(event) =>
                  follow(event, () => {
                    setOpenMobile(false)
                    navigate(id)
                  })
                }
              >
                <Icon aria-hidden />
                {!collapsed && <span>{label}</span>}
              </SidebarMenuLink>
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
          <SidebarHeader
            className={
              mobile ? "px-3 py-1.5" : collapsed ? "justify-center" : "ps-2 pe-target mb-2"
            }
          >
            <Logo compact={mobile || collapsed || mode === "rail"} home={() => navigate(home)} />
            {mode !== "wide" && <SidebarTrigger location={location} />}
            {mobile && appearance}
          </SidebarHeader>
        </header>
      }
    >
      <nav aria-label="Workspace" className="flex flex-col gap-5 flex-1">
        {mode === "wide" && <SidebarTrigger location={location} />}
        <SidebarContent className="gap-7">
          {group("Research")}
          {group("Simulations")}
          {group("Workspace")}
        </SidebarContent>
        <SidebarFooter>{!mobile && appearance}</SidebarFooter>
      </nav>
    </Sidebar>
  )
}
