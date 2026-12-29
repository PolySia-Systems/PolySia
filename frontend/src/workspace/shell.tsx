import { TabTheme, PageToolsSlot } from "./page-tools"
import { ApprovalReference, approvalReference } from "@/platform/preferences/approval-reference"
import type { useTabAppearance } from "@/platform/preferences/settings"
import { utc } from "@/platform/format/time"
import { TableSpacing, type Spacing } from "@/components/ui/table"
import { SidebarProvider } from "@/components/ui/sidebar"
import { createContext, useState, useContext, type ReactNode } from "react"
import { createPortal } from "react-dom"
const NoticeSlot = createContext<HTMLDivElement | null>(null)
export function WorkspaceNotice({ children }: { children: ReactNode }) {
  const slot = useContext(NoticeSlot)
  const [shown] = useState(() => utc(Date.now()))
  return (
    slot &&
    createPortal(
      <section className="min-w-0 wrap-anywhere" aria-label="Needs review">
        <p className="text-caption text-muted-foreground mb-1">Needs review · Shown {shown}</p>
        {children}
      </section>,
      slot
    )
  )
}
export function Workspace({
  children,
  navigation,
  appearance,
  hasTools,
  tableSpacing,
  hideNotices,
}: {
  hideNotices?: boolean
  tableSpacing?: Spacing
  children: ReactNode
  appearance: ReturnType<typeof useTabAppearance>
  hasTools: boolean
  navigation: ReactNode
}) {
  const [notices, setNotices] = useState<HTMLDivElement | null>(null)

  const [toolbar, setToolbar] = useState<HTMLDivElement | null>(null)
  return (
    <>
      <a
        className="sr-only focus-visible:not-sr-only focus-visible:fixed focus-visible:top-2 focus-visible:start-2 focus-visible:z-100 focus-visible:bg-surface focus-visible:p-4"
        href="#workspace"
      >
        Skip to content
      </a>
      <TabTheme value={appearance}>
        <PageToolsSlot value={{ toolbar, setToolbar }}>
          <SidebarProvider>
            {navigation}
            <main
              className={
                "@container col-start-2 row-start-2 mx-auto w-full min-w-0 px-4 pb-12 max-[420px]:px-3 max-[380px]:px-2 " +
                "group-data-[table-focus]/workspace:col-span-full group-data-[table-focus]/workspace:row-start-1 group-data-[table-focus]/workspace:py-0 group-data-[table-focus]/workspace:px-[clamp(1rem,1.5vw,2.25rem)] " +
                (hasTools
                  ? "min-[76rem]:px-5 min-[84rem]:px-gutter"
                  : "pt-3 min-[76rem]:px-5 min-[84rem]:px-gutter max-w-[1504px]")
              }
              id="workspace"
              tabIndex={-1}
            >
              <div ref={setNotices} className="mb-4 empty:hidden grid gap-2" />
              <NoticeSlot value={hideNotices ? null : notices}>
                <ApprovalReference value={approvalReference}>
                  <TableSpacing value={tableSpacing ?? "auto"}>{children}</TableSpacing>
                </ApprovalReference>
              </NoticeSlot>
            </main>
          </SidebarProvider>
        </PageToolsSlot>
      </TabTheme>
    </>
  )
}
