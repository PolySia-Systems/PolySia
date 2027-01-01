import "./premier.css"
import { TabTheme, PageToolsSlot } from "./page-tools"
import { ApprovalReference, approvalReference } from "@/platform/preferences/approval-reference"
import type { useTabAppearance } from "@/platform/preferences/settings"
import { utc } from "@/platform/format/time"
import { TableSpacing, type Spacing } from "@/components/ui/table"
import { SidebarProvider } from "@/components/ui/sidebar"
import { createContext, useState, useContext, type ReactNode } from "react"
import { createPortal } from "react-dom"
type Panel =
  | "Workspace pages"
  | "Profile and settings"
  | "Action center"
  | "System status"
  | "Help"
  | "Getting started"
export const ActionCenter = createContext<{
  panel?: Panel
  setPanel: (panel?: Panel) => void
  expanded: boolean
  expand: (value: boolean) => void
  alert: string
  flag: (value: string) => void
  connected: boolean
  reportConnection: (value: boolean) => void
  openedOrders: boolean
  noteOrders: (value: boolean) => void
}>({
  connected: false,
  reportConnection: () => {},
  openedOrders: false,
  noteOrders: () => {},
  setPanel: () => {},
  expanded: false,
  expand: () => {},
  alert: "",
  flag: () => {},
})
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

  const [panel, setPanel] = useState<Panel>()
  const [expanded, expand] = useState(false)
  const [connected, reportConnection] = useState(false)
  const [openedOrders, noteOrders] = useState(false)
  const [alert, flag] = useState("Checking restrictions and alerts.")
  const [rail, setRail] = useState<HTMLDivElement | null>(null)
  const [toolbar, setToolbar] = useState<HTMLDivElement | null>(null)
  return (
    <TabTheme value={appearance}>
      <PageToolsSlot value={{ toolbar, setToolbar, rail, setRail }}>
        <TableSpacing value={tableSpacing ?? "auto"}>
          <ActionCenter
            value={{
              panel,
              setPanel,
              expanded,
              expand,
              alert,
              flag,
              connected,
              reportConnection,
              openedOrders,
              noteOrders,
            }}
          >
            <SidebarProvider research={hasTools}>
              <a
                className="sr-only focus-visible:not-sr-only fixed z-50 bg-surface p-3"
                href="#workspace"
              >
                Skip to content
              </a>
              {navigation}
              <main
                id="workspace"
                tabIndex={-1}
                data-research={hasTools}
                className="@container min-w-0"
              >
                <div ref={setNotices} className="grid gap-2 empty:hidden" />
                <NoticeSlot value={hideNotices ? null : notices}>
                  <ApprovalReference value={approvalReference}>{children}</ApprovalReference>
                </NoticeSlot>
              </main>
            </SidebarProvider>
          </ActionCenter>
        </TableSpacing>
      </PageToolsSlot>
    </TabTheme>
  )
}
