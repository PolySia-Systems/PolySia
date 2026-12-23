import { ToolSlot, ThemeSwitch } from "./page-tools"
import { buttonVariants } from "@/components/ui/button"
import signal from "../../../brand/signal.svg"
import type { LucideIcon } from "lucide-react"
import { useContext, useLayoutEffect, type MouseEvent } from "react"
import {
  Sidebar,
  SidebarHeader,
  SidebarContent,
  SidebarGroup,
  SidebarMenu,
  SidebarMenuItem,
  SidebarMenuLink,
  SidebarTrigger,
  useSidebar,
} from "@/components/ui/sidebar"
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

function Logo({ home, compact, mobile }: { home: () => void; compact: boolean; mobile: boolean }) {
  return (
    <a
      className={
        "inline-flex min-w-target min-h-target items-center text-foreground " +
        (mobile
          ? "@container/brand min-w-target flex-1 max-w-[7rem] justify-start ps-1 gap-1"
          : compact
            ? "flex-col justify-center gap-0.5"
            : "gap-2 shrink-0")
      }
      href="/"
      onClick={(event) => follow(event, home)}
      translate="no"
      aria-label="PolySia home"
    >
      <img
        width={32}
        height={32}
        alt="PolySia"
        className={compact ? "size-7" : "size-8"}
        src={signal}
      />
      <span
        aria-hidden
        className={
          "font-bold tracking-tight " +
          (mobile ? "@max-[6rem]/brand:hidden text-lg" : compact ? "text-xs" : "text-[1.4375rem]")
        }
      >
        PolySia
      </span>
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
  hasTools,
  tabSettings,
  route,
  navigate,
}: {
  items: readonly Link<T>[]
  href: (id: T) => string
  home: T
  hasTools: boolean
  tabSettings: boolean
  route: T
  navigate: (id: T) => void
}) {
  const { mode, collapsed, setOpenMobile } = useSidebar()
  const slot = useContext(ToolSlot)
  const mobile = mode === "mobile"
  const themeInHeader = !tabSettings && (mobile || !hasTools)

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
  return (
    <Sidebar
      location={location}
      header={
        <header>
          <SidebarHeader
            className={
              mobile
                ? "px-1 gap-0 py-0.5 [@media(max-height:27rem)]:py-0"
                : collapsed
                  ? "justify-center"
                  : themeInHeader
                    ? "pe-target mb-2 gap-0 [&>a]:gap-1 [&>a_img]:size-6 [&>a_span]:text-lg"
                    : "ps-2 pe-target mb-2"
            }
          >
            {mobile && <SidebarTrigger location={location} />}
            <Logo
              mobile={mobile}
              compact={mobile || collapsed || mode === "rail"}
              home={() => navigate(home)}
            />
            {mode === "rail" && <SidebarTrigger location={location} />}
            {mobile && (
              <div
                ref={slot?.attach}
                className="flex flex-wrap max-w-full ms-auto items-center justify-end text-muted-foreground empty:hidden"
              />
            )}
            {themeInHeader && <ThemeSwitch />}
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
      </nav>
    </Sidebar>
  )
}
