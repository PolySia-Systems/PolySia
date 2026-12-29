import { ThemeSwitch, PageToolsSlot } from "./page-tools"
import { Button, buttonVariants } from "@/components/ui/button"
import { exitWorkspace, useSession, useRuntime } from "@/platform/preferences/session"
import signal from "../../../brand/signal.svg"
import { Info, LogOut, type LucideIcon } from "lucide-react"
import { useContext, useLayoutEffect, type MouseEvent } from "react"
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

export function SignalMark({ alt = "" }: { alt?: string }) {
  return <img width={32} height={32} alt={alt} className="size-[1.875rem] shrink-0" src={signal} />
}

function Logo({ home }: { home: () => void }) {
  return (
    <a
      className="ms-[calc(var(--rail)-1.5rem)] me-1 inline-flex min-h-target min-w-target shrink-0 items-center justify-center gap-1.5 text-foreground @min-[53rem]:me-[1.625rem]"
      href="/"
      onClick={(event) => follow(event, home)}
      translate="no"
      aria-label="PolySia home"
    >
      <SignalMark alt="PolySia" />
      <span
        aria-hidden
        className="text-[1.3125rem] font-[720] tracking-[-.055em] @max-[17rem]:hidden"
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
  const { collapsed, setOpen } = useSidebar()
  const { setToolbar } = useContext(PageToolsSlot)
  const session = useSession()
  const runtime = useRuntime(session.active)
  const service = runtime.isError ? undefined : runtime.data
  const operations = items.find((item) => item.id === "operations")
  const location = items.find((item) => item.id === route)!.label
  useLayoutEffect(() => setOpen(false), [route, setOpen])
  const group = (name: Link<T>["group"]) => (
    <SidebarGroup
      className={
        name === "Research"
          ? undefined
          : collapsed
            ? "before:mx-1.5 before:mb-2 before:border-t before:border-border"
            : "border-t pt-3 [@media(max-height:47rem)]:pt-2"
      }
    >
      <span
        className={
          collapsed
            ? "sr-only"
            : "text-xs tracking-[.07em] uppercase font-semibold px-2.5 text-muted-foreground"
        }
      >
        {name}
      </span>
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
        <SidebarHeader className="@container px-2 min-[53rem]:pe-5 min-[84rem]:pe-gutter py-1.5">
          <Logo home={() => navigate(home)} />
          {hasTools ? (
            <div data-page-tools ref={setToolbar} className="contents" />
          ) : (
            <span className="me-auto text-caption font-medium text-muted-foreground @max-[28rem]:hidden">
              {location}
            </span>
          )}
          {!tabSettings && (
            <div className="ms-auto flex items-center @min-[53rem]:ms-1 @min-[53rem]:before:me-1 @min-[53rem]:before:h-5 @min-[53rem]:before:border-s @min-[53rem]:before:border-divider">
              <ThemeSwitch />
            </div>
          )}
        </SidebarHeader>
      }
    >
      <SidebarContent>
        {group("Research")}
        {group("Simulations")}
        <div className="mt-auto">{group("Workspace")}</div>
        {session.active && operations && (
          <a
            className={
              collapsed
                ? "mx-auto flex size-target shrink-0 items-center justify-center rounded-control text-muted-foreground hover:bg-control"
                : "text-compact text-muted-foreground wrap-anywhere min-h-target px-2 leading-snug hover:text-primary"
            }
            title={collapsed ? "Installation details" : undefined}
            href={href(operations.id)}
            onClick={(event) => follow(event, () => navigate(operations.id))}
          >
            {collapsed && <Info aria-hidden className="size-5" />}
            <span className={collapsed ? "sr-only" : undefined}>
              PolySia v{session.version} · {session.target?.slice(-8)}
              <br />
              NautilusTrader {service?.release.packages["nautilus-trader"] ?? "unknown"}
              <br />
              Matching {runtime.isStale ? "unverified" : (service?.matching ?? "unverified")} ·
              Details
            </span>
          </a>
        )}
        {session.active && (
          <Button
            variant={collapsed ? "ghost" : "outline"}
            size={collapsed ? "icon" : "default"}
            className="mx-auto"
            title={collapsed ? "Sign out of all workspace sessions" : undefined}
            aria-label="Sign out of all workspace sessions"
            onClick={() => void exitWorkspace()}
          >
            <LogOut aria-hidden />
            {!collapsed && "Sign out"}
          </Button>
        )}
      </SidebarContent>
    </Sidebar>
  )
}
