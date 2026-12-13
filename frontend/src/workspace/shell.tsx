import type { ReactNode } from "react"
import { Monitor, Moon, Sun, Database } from "lucide-react"
import { ChoiceMenu } from "@/components/controls"
import { useAppearance, modes } from "@/platform/preferences/settings"
import lightLogo from "../../../brand/lockup-on-light.svg"
import darkLogo from "../../../brand/lockup-on-dark.svg"
import lightMark from "../../../brand/symbol-on-light.svg"
import darkMark from "../../../brand/symbol-on-dark.svg"

const frame =
  "@container mx-auto w-[min(100%-clamp(3rem,8vw,10rem),1504px)] max-[1150px]:w-[calc(100%-3rem)] max-[760px]:w-[calc(100%-2rem)] max-[420px]:w-[calc(100%-1.5rem)]"
export const navigationItem =
  "relative inline-flex h-full min-h-target items-center gap-2 [&_svg]:size-4.5 hover:text-primary aria-[current=page]:text-nav-current aria-[current=page]:after:absolute aria-[current=page]:after:inset-x-0 aria-[current=page]:after:-bottom-px aria-[current=page]:after:h-[3px] aria-[current=page]:after:rounded-t-sm aria-[current=page]:after:bg-current max-[760px]:aria-[current=page]:hidden"
const signs = { system: <Monitor />, light: <Sun />, dark: <Moon /> }
function Logo() {
  return (
    <a
      className="inline-flex min-w-target min-h-target items-center shrink-0 [&_img]:h-target [&_img]:w-auto @max-[26rem]:[&_img]:w-target @max-[26rem]:[&_img]:object-contain"
      href="/"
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

type Props = {
  source?: string
  navigation?: ReactNode
  children: ReactNode
}
export function Workspace({ source, navigation, children }: Props) {
  const theme = useAppearance()
  return (
    <>
      <a
        className="fixed top-2 start-2 z-100 bg-surface p-4 -translate-y-[150%] focus-visible:translate-y-0"
        href="#workspace"
      >
        Skip to content
      </a>
      <header className="bg-surface border-b">
        <div
          className={
            frame +
            " flex min-h-18 items-center gap-[clamp(2rem,4vw,4.5rem)] max-[960px]:gap-5 max-[760px]:gap-2.5 max-[760px]:min-h-band"
          }
        >
          <Logo />
          {navigation && (
            <nav
              className="flex items-center self-stretch gap-8 max-[960px]:gap-4 text-sm font-medium text-muted-foreground"
              aria-label="Workspace"
            >
              {navigation}
            </nav>
          )}
          <div className="ms-auto flex min-w-0 items-center gap-6 max-[1150px]:gap-3 max-[760px]:gap-1">
            {source && (
              <span
                className="flex items-center gap-2 text-caption text-muted-foreground wrap-anywhere max-w-72 [&>svg]:size-4 [&>svg]:shrink-0 max-[960px]:max-w-44 max-[960px]:text-xs max-[760px]:max-w-36 max-[760px]:leading-tight @max-[36rem]:text-[.6875rem] @max-[26rem]:[&>svg]:hidden"
                title={source}
              >
                <Database />
                {source}
              </span>
            )}
            <div className="min-[961px]:border-s min-[961px]:ps-4" title="Appearance for this tab">
              <ChoiceMenu
                className="border-transparent px-2 shadow-none max-[760px]:justify-center max-[760px]:[&>span]:hidden max-[760px]:[&>svg:last-child]:hidden"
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
        {children}
      </main>
    </>
  )
}
