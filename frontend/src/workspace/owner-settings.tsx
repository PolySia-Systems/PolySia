import type { ReactNode } from "react"
import {
  UserRound,
  Palette,
  SlidersHorizontal,
  ShieldCheck,
  Bell,
  Eye,
  PanelsTopLeft,
  Server,
} from "lucide-react"
import { useSession } from "@/platform/preferences/session"
import { profileTitle } from "@/platform/preferences/profile"
import { Segments } from "@/components/controls"
import { useOwnerProfile, ScreenControls } from "./privacy"
import { SessionControls } from "./sessions"
import { ProfileEditor, Portrait } from "./profile"

const sections = {
  profile: "Profile",
  appearance: "Appearance",
  preferences: "Preferences",
  security: "Security & sessions",
  notifications: "Notifications",
  privacy: "Privacy",
} as const
const icons = {
  profile: <UserRound />,
  appearance: <Palette />,
  preferences: <SlidersHorizontal />,
  security: <ShieldCheck />,
  notifications: <Bell />,
  privacy: <Eye />,
}

export type SettingsSection = keyof typeof sections

export function OwnerSettings({
  section,
  select,
  recovery,
  children,
  appearance,
  review,
}: {
  section: SettingsSection
  select: (next: SettingsSection) => void
  recovery: ReactNode
  children: ReactNode
  appearance: ReactNode
  review: ReactNode
}) {
  const session = useSession()
  const owner = useOwnerProfile()
  const { draft } = owner
  if (!session.active)
    return (
      <>
        {review}
        {appearance}
        {children}
      </>
    )
  return (
    <>
      <nav aria-label="Settings sections" className="min-w-0 overflow-x-auto">
        <Segments
          label="Settings section"
          options={sections}
          value={section}
          icons={icons}
          onChange={select}
          className="personalTabs w-full p-0 bg-transparent rounded-none"
          itemClassName="text-caption @max-[44rem]:text-xs @max-[44rem]:whitespace-normal @max-[44rem]:[&>svg]:hidden px-0 rounded-none bg-transparent! data-pressed:border-b-2 data-pressed:border-primary data-pressed:text-primary data-pressed:shadow-none! text-muted-foreground"
        />
      </nav>
      {section !== "preferences" && recovery}
      {section === "profile" && (
        <div className="personalGrid">
          <ProfileEditor owner={owner} />
          <aside
            className="ownerAside wpanel grid gap-4 wrap-anywhere"
            aria-label="Profile preview"
          >
            <h2 className="text-base">Preview</h2>
            <div className="personPreview">
              <Portrait profile={draft} large />
              <div className="grid gap-1">
                <strong className="text-base">
                  <bdi>{profileTitle(draft)}</bdi>
                </strong>
                <span className="text-muted-foreground">
                  {draft.handle ? "@" + draft.handle : "Local owner"}
                </span>
              </div>
            </div>
            <div className="flex items-center gap-3 border-t pt-4">
              <PanelsTopLeft aria-hidden className="size-4 shrink-0 text-muted-foreground" />
              <div>
                <bdi>{draft.space.trim() || "Workspace"}</bdi>
                <p className="text-caption text-muted-foreground">Workspace name</p>
              </div>
            </div>
            <div className="flex items-center gap-3 border-t pt-4">
              <Server aria-hidden className="size-4 shrink-0 text-muted-foreground" />
              <div>
                <bdi>{draft.server.trim() || "This installation"}</bdi>
                <p className="text-caption text-muted-foreground">Server name</p>
              </div>
            </div>
          </aside>
        </div>
      )}
      {section === "appearance" && <div className="wpanel">{appearance}</div>}
      {section === "security" && (
        <div className="wpanel">
          <SessionControls />
        </div>
      )}
      {section === "notifications" && (
        <div className="wpanel max-w-2xl">
          <ScreenControls section="notifications" />
        </div>
      )}
      {section === "privacy" && (
        <div className="wpanel max-w-2xl">
          <ScreenControls section="privacy" />
        </div>
      )}
      <div hidden={section !== "preferences"} className="grid gap-4">
        {review}
        {children}
      </div>
    </>
  )
}
