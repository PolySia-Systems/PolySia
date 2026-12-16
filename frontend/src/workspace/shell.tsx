import { utc } from "@/platform/format/time"
import { Navigation } from "./navigation"
import { createContext, useState, useContext, type ReactNode } from "react"
import { createPortal } from "react-dom"
import { Monitor, Moon, Sun, Database } from "lucide-react"
import { ChoiceMenu } from "@/components/controls"
import { useAppearance } from "@/platform/preferences/settings"
import { modes } from "@/domain/preferences"
import lightLogo from "../../../brand/lockup-on-light.svg"
import darkLogo from "../../../brand/lockup-on-dark.svg"
import lightMark from "../../../brand/symbol-on-light.svg"
import darkMark from "../../../brand/symbol-on-dark.svg"

const frame =
  "@container mx-auto w-[min(100%-clamp(3rem,8vw,10rem),1504px)] max-[1150px]:w-[calc(100%-3rem)] max-[760px]:w-[calc(100%-2rem)] max-[420px]:w-[calc(100%-1.5rem)]"
const signs = { system: <Monitor />, light: <Sun />, dark: <Moon /> }
function Logo({ home }: { home?: () => void }) {
  return (
    <a
      className="inline-flex min-w-target min-h-target items-center shrink-0 [&_img]:h-target [&_img]:w-auto @max-[26rem]:[&_img]:w-target @max-[26rem]:[&_img]:object-contain"
      href="/"
      onClick={(event) => {
        if (home && !event.metaKey && !event.ctrlKey && !event.shiftKey) {
          event.preventDefault()
          home()
        }
      }}
      aria-label="PolySia home"
    >
      <picture className="dark:hidden">
        <source media="(max-width: 760px)" srcSet={lightMark} />
        <img alt="PolySia" src={lightLogo} />
      </picture>
      <picture className="hidden dark:block">
        <source media="(max-width: 760px)" srcSet={darkMark} />
        <img alt="PolySia" src={darkLogo} />
      </picture>
    </a>
  )
}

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
const HeaderSlots = createContext<{
  actions: HTMLSpanElement | null
  source: HTMLSpanElement | null
}>({ actions: null, source: null })
export function WorkspaceTools({ source, children }: { source?: string; children?: ReactNode }) {
  const slots = useContext(HeaderSlots)
  return (
    <>
      {slots.actions && children && createPortal(children, slots.actions)}
      {slots.source &&
        source &&
        createPortal(
          <span
            className="flex items-center gap-2 text-caption text-muted-foreground wrap-anywhere max-w-72 [&_svg]:size-4 [&_svg]:shrink-0 max-[960px]:max-w-44 max-[960px]:text-xs max-[760px]:max-w-36 max-[760px]:leading-tight @max-[36rem]:text-[.6875rem] @max-[26rem]:[&_svg]:hidden"
            title={source}
          >
            <Database />
            {source}
          </span>,
          slots.source
        )}
    </>
  )
}
export function Workspace({ children, home }: { children: ReactNode; home?: () => void }) {
  const [actions, setActions] = useState<HTMLSpanElement | null>(null)
  const [source, setSource] = useState<HTMLSpanElement | null>(null)
  const [notices, setNotices] = useState<HTMLDivElement | null>(null)
  const theme = useAppearance()
  return (
    <>
      <a
        className="sr-only focus-visible:not-sr-only focus-visible:fixed focus-visible:top-2 focus-visible:start-2 focus-visible:z-100 focus-visible:bg-surface focus-visible:p-4"
        href="#workspace"
      >
        Skip to content
      </a>
      <header className="@container bg-surface border-b">
        <div
          className={
            frame +
            " flex flex-wrap min-h-18 items-center gap-[clamp(2rem,4vw,4.5rem)] @max-[88rem]:gap-4 @max-[52rem]:gap-3 @max-[20rem]:justify-between @max-[20rem]:gap-1 @max-[20rem]:py-1 max-[960px]:gap-5 max-[760px]:gap-2.5 max-[760px]:min-h-band"
          }
        >
          <Logo home={home} />
          <Navigation actions={<span className="contents" ref={setActions} />} />
          <div className="ms-auto flex min-w-0 items-center gap-6 @max-[20rem]:has-[>span:not(:empty)]:w-full @max-[20rem]:justify-between max-[1150px]:gap-3 max-[760px]:gap-1">
            <span className="contents" ref={setSource} />
            <div
              className="@min-[57rem]:border-s @min-[57rem]:ps-4"
              title="Appearance for this tab"
            >
              <ChoiceMenu
                className="border-transparent px-2 shadow-none @max-[46rem]:justify-center @max-[46rem]:[&>span]:hidden @max-[46rem]:[&>svg:last-child]:hidden"
                label="Appearance for this tab"
                icon={signs[theme.value]}
                options={modes}
                value={theme.value}
                onChange={theme.change}
              />
            </div>
          </div>
        </div>
      </header>

      <main className={frame + " pt-8 pb-12 max-[760px]:pt-6"} id="workspace" tabIndex={-1}>
        <div ref={setNotices} className="mb-4 empty:hidden grid gap-2" />
        <NoticeSlot value={notices}>
          <HeaderSlots value={{ source, actions }}>{children}</HeaderSlots>
        </NoticeSlot>
      </main>
    </>
  )
}
