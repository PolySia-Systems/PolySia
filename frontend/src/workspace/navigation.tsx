import { GettingStarted, GuideSteps, useGuide } from "./getting-started"
import { ScreenControls, useOwnerProfile } from "./privacy"
import { ActivityFeed } from "./activity-feed"
import { Privacy, PrivateDetails } from "@/components/private"
import { ActionCenter } from "./shell"
import { ThemeSwitch, PageToolsSlot } from "./page-tools"
import { Button, buttonVariants } from "@/components/ui/button"
import { SessionControls } from "./sessions"
import { useSession, useRuntime } from "@/platform/preferences/session"
import signal from "../../../brand/signal.svg"
import {
  Activity,
  Bell,
  CircleHelp,
  Grid2X2,
  Keyboard,
  Wallet,
  ChevronDown,
  type LucideIcon,
} from "lucide-react"
import { useContext, useLayoutEffect, type MouseEvent } from "react"
import { Sidebar, SidebarTrigger, SidebarMenuLink, useSidebar } from "@/components/ui/sidebar"
import {
  Sheet,
  SheetContent,
  SheetHeader,
  SheetTitle,
  SheetDescription,
} from "@/components/ui/sheet"
import type { ReactNode } from "react"
import { Portrait, ProfileEditor } from "./profile"
import { profileTitle } from "@/platform/preferences/profile"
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

type Link<T> = {
  id: T
  label: string
  group: "Research" | "Strategies" | "Workspace"
  Icon: LucideIcon
}
export function Navigation<T extends string>({
  items,
  href,
  home,
  hasTools,
  tabSettings,
  density,
  systemHost,
  connectAccount,
  route,
  navigate,
}: {
  items: readonly Link<T>[]
  href: (id: T) => string
  home: T
  hasTools: boolean
  tabSettings: boolean
  density?: ReactNode
  systemHost?: ReactNode
  connectAccount?: () => void
  route: T
  navigate: (id: T) => void
}) {
  const { collapsed, setOpen } = useSidebar()
  const masked = useContext(Privacy)
  const { expanded, expand, alert: needsReview } = useContext(ActionCenter)
  const { setToolbar, setRail } = useContext(PageToolsSlot)
  const session = useSession()
  const owner = useOwnerProfile()
  const alert = session.active && needsReview
  const runtime = useRuntime(session.active)
  const service = runtime.isError ? undefined : runtime.data
  const operations = items.find((item) => item.id === "operations")
  const location = items.find((item) => item.id === route)!.label
  const { panel, setPanel } = useContext(ActionCenter)
  const progress = useGuide(owner.personalized, masked)
  useLayoutEffect(() => {
    setOpen(false)
    setPanel(undefined)
  }, [route, setOpen, setPanel])
  const settings = items.find((item) => item.id === "settings")
  const group = (name: Link<T>["group"]) => (
    <div role="group" aria-label={name}>
      <div className="rail-h">{name}</div>
      {items
        .filter((item) => item.group === name)
        .map(({ id, label, Icon }) => (
          <SidebarMenuLink
            key={id}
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
            <Icon className="icon" aria-hidden />
            {!collapsed && <span>{label}</span>}
          </SidebarMenuLink>
        ))}
    </div>
  )
  const destination = (item: Link<T>) => (
    <a
      key={item.id}
      className={buttonVariants({ variant: "ghost" })}
      href={href(item.id)}
      onClick={(event) =>
        follow(event, () => {
          setPanel(undefined)
          navigate(item.id)
        })
      }
    >
      <item.Icon aria-hidden />
      {item.label}
    </a>
  )
  const status =
    !service || runtime.isStale || runtime.isFetching || !navigator.onLine
      ? "unverified"
      : (service.matching ?? "unverified")
  return (
    <Sidebar
      location={location}
      header={
        <>
          <header id="masthead">
            <div className="brand">
              <SidebarTrigger location={location} />
              <a
                aria-label="PolySia home"
                href={href(home)}
                onClick={(event) => follow(event, () => navigate(home))}
              >
                <span className="symbol">
                  <SignalMark />
                </span>
                <span className="wordmark">PolySia</span>
              </a>
            </div>
            {hasTools && <div data-page-tools ref={setToolbar} className="contents" />}
            <Button
              className="sample"
              id="switcher"
              variant="ghost"
              aria-label="Workspace pages"
              onClick={() => setPanel("Workspace pages")}
            >
              <Grid2X2 aria-hidden />
              <span className="truncate max-w-36">
                <bdi>{owner.profile.space.trim() || "Workspace"}</bdi>
              </span>
              <ChevronDown aria-hidden />
            </Button>
            <div id="utils">
              {service && (
                <Button
                  variant="ghost"
                  className="sample"
                  aria-label={"Matching status · " + status}
                  onClick={() => setPanel("Action center")}
                >
                  <Activity aria-hidden />
                  {status}
                </Button>
              )}
              {density}
              <Button
                className="hit desk"
                size="icon"
                variant="ghost"
                title="Help"
                aria-label="Help"
                onClick={() => setPanel("Help")}
              >
                <CircleHelp aria-hidden />
              </Button>
              {!tabSettings && <ThemeSwitch />}
              <Button
                className="hit inboxBtn"
                size="icon"
                variant="ghost"
                title="Action center"
                aria-label={alert || owner.dirty ? "Action center · Needs review" : "Action center"}
                aria-haspopup="dialog"
                aria-expanded={panel === "Action center"}
                onClick={() => setPanel("Action center")}
              >
                <Bell aria-hidden />
                {(alert || owner.dirty) && <span className="attentionDot" />}
              </Button>
              <i />
              <div id="operator">
                {operations && (
                  <Button
                    variant="ghost"
                    aria-label="System status and Command Center"
                    className={
                      status === "available" && service?.ready && !alert && !runtime.isFetching
                        ? "systemButton good"
                        : "systemButton caution"
                    }
                    aria-haspopup="dialog"
                    onClick={() => setPanel("System status")}
                  >
                    <Activity aria-hidden />
                    <span>System</span>
                    <ChevronDown aria-hidden />
                  </Button>
                )}
                {connectAccount && (
                  <Button
                    variant="ghost"
                    className="connectBtn"
                    id="connect-account"
                    aria-label="Connect account - Open setup"
                    onClick={connectAccount}
                  >
                    <Wallet aria-hidden />
                    <span>
                      Connect<span className="fullLink"> account</span>
                    </span>
                  </Button>
                )}
              </div>
              <Button
                className="ownerBtn"
                variant="ghost"
                size="icon"
                aria-label="Profile and settings"
                title={owner.dirty ? "Unsaved profile changes" : profileTitle(owner.profile)}
                onClick={() => setPanel("Profile and settings")}
              >
                <Portrait profile={owner.profile} />
              </Button>
            </div>
          </header>
          <Sheet
            open={!!panel}
            onOpenChange={(open) => {
              if (!open) setPanel(undefined)
            }}
          >
            <SheetContent className="w-full max-w-md">
              <SheetHeader>
                <SheetTitle>{panel}</SheetTitle>
                <SheetDescription>Workspace · {location}</SheetDescription>
              </SheetHeader>
              <div className="grid min-w-0 grid-cols-1 gap-3 py-1">
                {panel === "Workspace pages" && items.map(destination)}
                {panel === "Getting started" && session.active && (
                  <GuideSteps progress={progress} connect={connectAccount} />
                )}
                {panel === "Help" && (
                  <>
                    <GettingStarted />
                    <p>Use the sidebar to switch tools. Saved research stays in this workspace.</p>
                    {hasTools && (
                      <p>
                        <Keyboard aria-hidden /> Press / to search the current list. Escape closes
                        the search.
                      </p>
                    )}
                  </>
                )}
                {panel === "System status" && (
                  <>
                    <dl className="systemSummary">
                      {owner.profile.server.trim() && (
                        <div>
                          <dt>Server alias</dt>
                          <dd className="wrap-anywhere">
                            <bdi>{owner.profile.server}</bdi>
                          </dd>
                        </div>
                      )}
                      <div>
                        <dt>Service</dt>
                        <dd>
                          {status === "unverified"
                            ? "Unverified"
                            : service?.ready
                              ? "Ready"
                              : "Not ready"}
                        </dd>
                      </div>
                      <div>
                        <dt>Matching</dt>
                        <dd>{status}</dd>
                      </div>
                      <div>
                        <dt>Mode</dt>
                        <dd>{status === "unverified" ? "Unknown" : service?.mode}</dd>
                      </div>
                      <div>
                        <dt>PolySia</dt>
                        <dd>{session.version ?? service?.release.version ?? "Unknown"}</dd>
                      </div>
                      <div>
                        <dt>NautilusTrader</dt>
                        <dd>{service?.release.packages["nautilus-trader"] ?? "Unknown"}</dd>
                      </div>
                      <div>
                        <dt>Polymarket SDK</dt>
                        <dd>{service?.release.packages["polymarket-client"] ?? "Unknown"}</dd>
                      </div>
                    </dl>
                    <p role="status">
                      {runtime.dataUpdatedAt
                        ? "Last check · " + new Date(runtime.dataUpdatedAt).toISOString()
                        : "No verified check"}
                    </p>
                    <p>Service readiness does not grant trading access.</p>
                    {systemHost && (
                      <PrivateDetails label="Host details">{systemHost}</PrivateDetails>
                    )}
                    <Button
                      variant="outline"
                      disabled={runtime.isFetching}
                      onClick={() => void runtime.refetch()}
                    >
                      Check service
                    </Button>
                    {operations && (
                      <Button
                        onClick={() => {
                          setPanel(undefined)
                          navigate(operations.id)
                        }}
                      >
                        Open Command Center
                      </Button>
                    )}
                  </>
                )}
                {panel === "Action center" && (
                  <>
                    {session.active && <ActivityFeed />}
                    {owner.dirty && (
                      <Button variant="outline" onClick={() => setPanel("Profile and settings")}>
                        Resume profile edits
                      </Button>
                    )}
                    {alert && <p role="status">{alert}</p>}
                    {session.active &&
                      (masked ? (
                        <Button variant="outline" onClick={() => setPanel("Profile and settings")}>
                          Private details hidden · Review privacy
                        </Button>
                      ) : (
                        <Button
                          variant="outline"
                          onClick={() => {
                            setPanel(undefined)
                            const collapse = route === home && expanded
                            expand(!collapse)
                            if (route !== home) navigate(home)
                            if (!collapse)
                              requestAnimationFrame(() =>
                                document.getElementById("account-overview")?.focus()
                              )
                          }}
                        >
                          {route === home && expanded
                            ? "Collapse account overview"
                            : "Account overview"}
                        </Button>
                      ))}
                    {operations && (
                      <Button variant="outline" onClick={() => setPanel("System status")}>
                        System status
                      </Button>
                    )}
                    <p>Matching · {status}</p>
                    {session.active && (
                      <p>
                        PolySia v{session.version} · {session.target?.slice(-8)}
                        <br />
                        NautilusTrader {service?.release.packages["nautilus-trader"] ?? "unknown"}
                      </p>
                    )}
                    {operations && destination(operations)}
                    <GettingStarted />
                  </>
                )}
                {panel === "Profile and settings" && (
                  <>
                    {session.active && <ScreenControls />}
                    <ProfileEditor owner={owner} />
                    {settings && destination(settings)}
                    <GettingStarted />
                    {session.active && <SessionControls />}
                  </>
                )}
              </div>
            </SheetContent>
          </Sheet>
        </>
      }
    >
      {group("Research")}
      <hr />
      {group("Strategies")}
      <div ref={setRail} className="shortcuts empty:hidden" />
      <div className="railtail">
        <hr />
        {operations && (
          <Button
            variant="ghost"
            className="nav systemShortcut"
            aria-label="System status"
            title="System status"
            onClick={() => {
              setOpen(false)
              setPanel("System status")
            }}
          >
            <Activity aria-hidden />
            <small>System</small>
          </Button>
        )}
        {group("Workspace")}
        <Button
          variant="ghost"
          className="nav"
          title="Keyboard shortcuts"
          aria-label="Keyboard shortcuts"
          onClick={() => {
            setOpen(false)
            setPanel("Help")
          }}
        >
          <Keyboard aria-hidden />
          <small>Shortcuts</small>
        </Button>
      </div>
    </Sidebar>
  )
}
