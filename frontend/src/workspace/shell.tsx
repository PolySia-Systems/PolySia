import { ToolSlot, TabTheme, PageAppearance } from "./page-tools"
import type { useTabAppearance } from "@/platform/preferences/settings"
import { utc } from "@/platform/format/time"
import { TableSpacing, type Spacing } from "@/components/ui/table"
import { SidebarProvider } from "@/components/ui/sidebar"
import { createContext, useState, useContext, useLayoutEffect, useRef, type ReactNode } from "react"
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
  const [element, attach] = useState<HTMLDivElement | null>(null)
  const [notices, setNotices] = useState<HTMLDivElement | null>(null)

  const content = useRef<HTMLElement>(null)
  useLayoutEffect(() => {
    const root = content.current!
    // The sidebar resolves its initial mode before the first observation.
    // That first delivery must not undo a scroll to another row.
    let width: number | undefined
    const resize = new ResizeObserver(() => {
      const previous = width
      width = root.clientWidth
      if (previous === undefined || previous === width) return
      const focused = document.activeElement
      if (
        !(focused instanceof HTMLElement) ||
        focused === root ||
        !root.contains(focused) ||
        !focused.getClientRects().length
      )
        return
      const { top, bottom, height } = focused.getBoundingClientRect()
      if (
        top >= window.innerHeight ||
        bottom <= 0 ||
        (height <= window.innerHeight && (top < 0 || bottom > window.innerHeight))
      )
        focused.scrollIntoView({ block: height > window.innerHeight ? "start" : "nearest" })
    })
    resize.observe(root)
    return () => resize.disconnect()
  }, [])
  return (
    <>
      <a
        className="sr-only focus-visible:not-sr-only focus-visible:fixed focus-visible:top-2 focus-visible:start-2 focus-visible:z-100 focus-visible:bg-surface focus-visible:p-4"
        href="#workspace"
      >
        Skip to content
      </a>
      <TabTheme value={appearance}>
        <ToolSlot value={{ element, attach }}>
          <SidebarProvider>
            {navigation}
            <main
              className={
                "@container min-w-0 flex-auto w-0 max-w-[1504px] mx-auto px-4 pb-12 max-[420px]:px-3 max-[380px]:px-2 " +
                "group-data-[table-focus]/workspace:max-w-none group-data-[table-focus]/workspace:py-0 group-data-[table-focus]/workspace:px-[clamp(1rem,1.5vw,2.25rem)] " +
                (hasTools
                  ? "pt-1 min-[76rem]:px-5 min-[84rem]:px-7"
                  : "pt-6 max-[760px]:pt-4 min-[76rem]:px-7")
              }
              ref={content}
              id="workspace"
              tabIndex={-1}
            >
              <div ref={setNotices} className="mb-4 empty:hidden grid gap-2" />
              {hasTools && <PageAppearance />}
              <NoticeSlot value={hideNotices ? null : notices}>
                <TableSpacing value={tableSpacing ?? "auto"}>{children}</TableSpacing>
              </NoticeSlot>
            </main>
          </SidebarProvider>
        </ToolSlot>
      </TabTheme>
    </>
  )
}
