import { ThemeSwitch } from "./page-tools"
import { Button, buttonVariants } from "@/components/ui/button"
import { exitWorkspace, useSession, useRuntime } from "@/platform/preferences/session"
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

function Logo({ home }: { home: () => void }) {
  const { mode, collapsed } = useSidebar()
  return (
    <a
      className={
        "inline-flex min-w-target min-h-target items-center text-foreground " +
        (collapsed ? "flex-col justify-center gap-0.5" : "gap-2")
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
        className={collapsed ? "size-7" : "size-8"}
        src={signal}
      />
      <span
        aria-hidden
        className={
          "font-bold tracking-tight " +
          (collapsed ? "text-xs" : mode === "bar" ? "text-lg" : "text-[1.4375rem]")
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
  const { mode, collapsed, setOpen } = useSidebar()
  const session = useSession()
  const runtime = useRuntime(session.active)
  const service = runtime.isError ? undefined : runtime.data
  const operations = items.find((item) => item.id === "operations")
  const themeInHeader = !tabSettings && !hasTools
  const location = items.find((item) => item.id === route)!.label
  useLayoutEffect(() => setOpen(false), [route, setOpen])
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
                data-destination={id}
                tooltip={label}
                isActive={route === id}
                aria-label={id === "library" ? "Research library" : label}
                href={href(id)}
                onClick={(event) =>
                  follow(event, () => {
                    setOpen(false)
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
              mode === "bar"
                ? "ps-13 pe-1 py-0.5"
                : collapsed
                  ? "justify-center"
                  : "ps-2 pe-target mb-2"
            }
          >
            <Logo home={() => navigate(home)} />
            {themeInHeader && <ThemeSwitch />}
          </SidebarHeader>
        </header>
      }
    >
      <SidebarContent className="gap-7">
        {group("Research")}
        {group("Simulations")}
        {group("Workspace")}
        {session.active && operations && (
          <a
            className="text-caption text-muted-foreground wrap-anywhere min-h-target"
            href={href(operations.id)}
            onClick={(event) => follow(event, () => navigate(operations.id))}
          >
            PolySia v{session.version} · {session.target?.slice(-8)}
            <br />
            NautilusTrader {service?.release.packages["nautilus-trader"] ?? "unknown"}
            <br />
            Matching {runtime.isStale ? "unverified" : (service?.matching ?? "unverified")} ·
            Details
          </a>
        )}
        {session.active && (
          <Button
            variant="outline"
            aria-label="Sign out of all workspace sessions"
            onClick={() => void exitWorkspace()}
          >
            Sign out
          </Button>
        )}
      </SidebarContent>
    </Sidebar>
  )
}
